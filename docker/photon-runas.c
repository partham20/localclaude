/*
 * photon-runas: runs a program as one person's own Linux user (server mode, "Separate Linux users").
 *
 * Photon's server process runs as one unprivileged account (the "caller"). With separate Linux users on,
 * each person's Claude Code, terminals and engines run as their own Linux user, who can only reach
 * their own folder. This small program is the only part that needs root to do that. It is installed
 * setuid root, mode 4750, group = the caller's group, so only the caller (and root) can run it.
 *
 *   photon-runas check                     can it switch users here, and does the folder disk take ACLs?
 *   photon-runas setup <uid> <name>        the Linux user and the folder <users_dir>/<name> for them
 *   photon-runas exec <uid> <dir> <prog> [args...]
 *                                          run <prog> as <uid> in <dir>, with the caller's environment
 *
 * What it will do comes from /etc/photon-runas.conf, written by the container's entrypoint as root:
 *   caller_uid=1000  caller_gid=1000  uid_min=50000  uid_max=59999  users_dir=/workspace/users
 *
 * A person's folder belongs to their own user and group, mode 0770. An ACL gives the caller's group
 * (the server and, on the host, its owner) read and write, and new files made there by the server
 * belong to the person too. Other people's users get nothing.
 *
 * `exec` stays as a small parent while the program runs, so the server can still stop it: the parent
 * keeps the caller's real uid (the server may signal it) and passes on signals sent with kill(); if
 * the parent is killed outright, the program gets SIGKILL too. The program itself has no way back.
 */
#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <grp.h>
#include <limits.h>
#include <pwd.h>
#include <signal.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/prctl.h>
#include <sys/stat.h>
#include <sys/types.h>
#include <sys/wait.h>
#include <sys/xattr.h>
#include <unistd.h>

#define CONF "/etc/photon-runas.conf"

static struct {
  long caller_uid, caller_gid, uid_min, uid_max;
  char users_dir[PATH_MAX];
} conf = {-1, -1, -1, -1, ""};

static void die(int code, const char *fmt, const char *arg) {
  fprintf(stderr, "photon-runas: ");
  fprintf(stderr, fmt, arg ? arg : "");
  fprintf(stderr, "\n");
  exit(code);
}

static long number(const char *s, long lo, long hi) {
  char *end;
  errno = 0;
  if (!s || !*s) return -1;
  long v = strtol(s, &end, 10);
  if (errno || *end || v < lo || v > hi) return -1;
  return v;
}

static void read_conf(void) {
  int fd = open(CONF, O_RDONLY | O_NOFOLLOW | O_CLOEXEC);
  if (fd < 0) die(2, "%s is missing (start the container as root, see docs/self-hosting.md)", CONF);
  struct stat st;
  if (fstat(fd, &st) || st.st_uid != 0 || (st.st_mode & 022) || !S_ISREG(st.st_mode)) die(2, "%s must belong to root and not be writable by others", CONF);
  FILE *f = fdopen(fd, "r");
  char line[PATH_MAX + 64];
  while (f && fgets(line, sizeof line, f)) {
    line[strcspn(line, "\r\n")] = 0;
    char *eq = strchr(line, '=');
    if (!eq) continue;
    *eq = 0;
    const char *k = line, *v = eq + 1;
    if (!strcmp(k, "caller_uid")) conf.caller_uid = number(v, 1, 0x7fffffff);
    else if (!strcmp(k, "caller_gid")) conf.caller_gid = number(v, 0, 0x7fffffff);
    else if (!strcmp(k, "uid_min")) conf.uid_min = number(v, 1000, 0x7ffffff0);
    else if (!strcmp(k, "uid_max")) conf.uid_max = number(v, 1000, 0x7ffffff0);
    else if (!strcmp(k, "users_dir") && v[0] == '/' && strlen(v) < sizeof conf.users_dir && !strstr(v, "/.")) strcpy(conf.users_dir, v);
  }
  if (f) fclose(f);
  if (conf.caller_uid < 1 || conf.caller_gid < 0 || conf.uid_min < 1000 || conf.uid_max < conf.uid_min || !conf.users_dir[0])
    die(2, "%s is incomplete", CONF);
  if ((conf.caller_uid >= conf.uid_min && conf.caller_uid <= conf.uid_max) || (conf.caller_gid >= conf.uid_min && conf.caller_gid <= conf.uid_max))
    die(2, "the server's own uid/gid is inside the range for people (%s)", CONF);
}

/** Only the server's account (or root) may use this. */
static void check_caller(void) {
  uid_t r = getuid();
  if (r != 0 && (long)r != conf.caller_uid) die(2, "only the Photon server may run this%s", NULL);
}

static uid_t person_uid(const char *s) {
  long v = number(s, conf.uid_min, conf.uid_max);
  if (v < 0) die(2, "not a uid for a person: %s", s);
  return (uid_t)v;
}

static int valid_name(const char *s) {
  size_t n = strlen(s);
  if (n < 1 || n > 32) return 0;
  if (!((s[0] >= 'a' && s[0] <= 'z') || (s[0] >= '0' && s[0] <= '9'))) return 0;
  for (size_t i = 0; i < n; i++) {
    char c = s[i];
    if (!((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '-' || c == '_' || c == '.')) return 0;
  }
  return 1;
}

/** The folder that holds everyone's folders: a real directory owned by root or the server, not writable by others. */
static int open_users_dir(void) {
  int fd = open(conf.users_dir, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
  if (fd < 0) die(3, "can't open %s", conf.users_dir);
  struct stat st;
  if (fstat(fd, &st) || !S_ISDIR(st.st_mode) || (st.st_uid != 0 && (long)st.st_uid != conf.caller_uid) || (st.st_mode & 002))
    die(3, "%s must be a folder of the server's, not writable by others", conf.users_dir);
  return fd;
}

/* ---------------------------------------------------------------- POSIX ACLs (as the kernel stores them) */
#define ACL_USER_OBJ 0x01
#define ACL_USER 0x02
#define ACL_GROUP_OBJ 0x04
#define ACL_GROUP 0x08
#define ACL_MASK 0x10
#define ACL_OTHER 0x20
#define NO_ID 0xffffffffu

struct acl_entry {
  uint16_t tag, perm;
  uint32_t id;
};

/** Access ACL: owner, own group and the server's group rwx; nobody else. Default ACL (folders): the same, plus the person by name. */
static int set_acls(int fd, uid_t uid) {
  struct {
    uint32_t version;
    struct acl_entry e[6];
  } __attribute__((packed)) a;
  size_t n = 0;
  a.version = 2;
  a.e[n++] = (struct acl_entry){ACL_USER_OBJ, 7, NO_ID};
  a.e[n++] = (struct acl_entry){ACL_GROUP_OBJ, 7, NO_ID};
  a.e[n++] = (struct acl_entry){ACL_GROUP, 7, (uint32_t)conf.caller_gid};
  a.e[n++] = (struct acl_entry){ACL_MASK, 7, NO_ID};
  a.e[n++] = (struct acl_entry){ACL_OTHER, 0, NO_ID};
  if (fsetxattr(fd, "system.posix_acl_access", &a, 4 + n * sizeof(struct acl_entry), 0)) return -1;
  n = 0;
  a.e[n++] = (struct acl_entry){ACL_USER_OBJ, 7, NO_ID};
  a.e[n++] = (struct acl_entry){ACL_USER, 7, (uint32_t)uid};
  a.e[n++] = (struct acl_entry){ACL_GROUP_OBJ, 7, NO_ID};
  a.e[n++] = (struct acl_entry){ACL_GROUP, 7, (uint32_t)conf.caller_gid};
  a.e[n++] = (struct acl_entry){ACL_MASK, 7, NO_ID};
  a.e[n++] = (struct acl_entry){ACL_OTHER, 0, NO_ID};
  return fsetxattr(fd, "system.posix_acl_default", &a, 4 + n * sizeof(struct acl_entry), 0);
}

/* ---------------------------------------------------------------- check */
static int cmd_check(void) {
  pid_t p = fork();
  if (p < 0) die(4, "fork failed%s", NULL);
  if (p == 0) {
    uid_t u = (uid_t)conf.uid_min;
    if (setgroups(0, NULL) || setresgid(u, u, u) || setresuid(u, u, u) || setuid(0) == 0) _exit(1);
    _exit(0);
  }
  int st;
  while (waitpid(p, &st, 0) < 0 && errno == EINTR) {
  }
  if (!WIFEXITED(st) || WEXITSTATUS(st)) die(4, "can't switch users here (the container needs to start as root, with SETUID and SETGID)%s", NULL);
  int dfd = open_users_dir();
  char name[64];
  snprintf(name, sizeof name, ".photon-check-%d", (int)getpid());
  if (mkdirat(dfd, name, 0700)) die(3, "can't make a folder in %s", conf.users_dir);
  int fd = openat(dfd, name, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
  int ok = fd >= 0 && set_acls(fd, (uid_t)conf.uid_min) == 0;
  if (fd >= 0) close(fd);
  unlinkat(dfd, name, AT_REMOVEDIR);
  if (!ok) die(5, "the disk under %s doesn't take ACLs", conf.users_dir);
  printf("ok\n");
  return 0;
}

/* ---------------------------------------------------------------- setup */
static void add_account(uid_t uid, const char *name, const char *home) {
  char login[48];
  snprintf(login, sizeof login, "photon-%s", name);
  if (strlen(login) > 32 || getpwnam(login) || getgrnam(login)) snprintf(login, sizeof login, "photon%u", (unsigned)uid);
  const char *shell = access("/bin/bash", X_OK) == 0 ? "/bin/bash" : "/bin/sh";
  if (!getgrgid(uid)) {
    int fd = open("/etc/group", O_WRONLY | O_APPEND | O_NOFOLLOW | O_CLOEXEC);
    if (fd < 0 || dprintf(fd, "%s:x:%u:\n", login, (unsigned)uid) < 0) die(6, "can't add to /etc/group%s", NULL);
    close(fd);
  }
  if (!getpwuid(uid)) {
    int fd = open("/etc/passwd", O_WRONLY | O_APPEND | O_NOFOLLOW | O_CLOEXEC);
    if (fd < 0 || dprintf(fd, "%s:x:%u:%u:Photon %s:%s:%s\n", login, (unsigned)uid, (unsigned)uid, name, home, shell) < 0) die(6, "can't add to /etc/passwd%s", NULL);
    close(fd);
  }
}

static int cmd_setup(const char *uid_s, const char *name) {
  uid_t uid = person_uid(uid_s);
  if (!valid_name(name)) die(2, "not a folder name: %s", name);
  int dfd = open_users_dir();
  if (mkdirat(dfd, name, 0700) && errno != EEXIST) die(3, "can't make the folder %s", name);
  int fd = openat(dfd, name, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
  if (fd < 0) die(3, "%s isn't a folder", name);
  struct stat st;
  if (fstat(fd, &st)) die(3, "can't read %s", name);
  /* never take over a folder that is someone else's */
  if (st.st_uid != 0 && st.st_uid != uid && (long)st.st_uid != conf.caller_uid) die(3, "%s belongs to another user", name);
  if (fchown(fd, uid, uid) || fchmod(fd, 0770)) die(3, "can't give %s to its person", name);
  if (set_acls(fd, uid)) die(5, "the disk under %s doesn't take ACLs", conf.users_dir);
  close(fd);
  close(dfd);
  char home[PATH_MAX];
  if (snprintf(home, sizeof home, "%s/%s", conf.users_dir, name) >= (int)sizeof home) die(3, "path too long%s", NULL);
  add_account(uid, name, home);
  printf("ok %s\n", home);
  return 0;
}

/* ---------------------------------------------------------------- exec */
static volatile pid_t child = 0;

static void forward(int sig, siginfo_t *si, void *ctx) {
  (void)ctx;
  /* a signal from the terminal (Ctrl-C, hang-up) reaches the program by itself; one sent with kill() is passed on */
  if (child > 0 && si && si->si_code <= 0) kill(child, sig);
}

static const int FORWARDED[] = {SIGTERM, SIGHUP, SIGINT, SIGQUIT, SIGUSR1, SIGUSR2, SIGALRM, SIGCONT};

static int cmd_exec(const char *uid_s, const char *dir, char **argv) {
  uid_t uid = person_uid(uid_s);
  gid_t gid = (gid_t)uid;
  uid_t caller = getuid();
  gid_t caller_gid = getgid();
  if (dir[0] != '/') die(2, "the folder must be a full path: %s", dir);

  sigset_t all, old;
  sigfillset(&all);
  sigprocmask(SIG_BLOCK, &all, &old);
  struct sigaction sa;
  memset(&sa, 0, sizeof sa);
  sa.sa_sigaction = forward;
  sa.sa_flags = SA_SIGINFO | SA_RESTART;
  sigemptyset(&sa.sa_mask);
  for (size_t i = 0; i < sizeof FORWARDED / sizeof *FORWARDED; i++) sigaction(FORWARDED[i], &sa, NULL);

  pid_t parent = getpid();
  pid_t p = fork();
  if (p < 0) die(4, "fork failed%s", NULL);
  if (p == 0) {
    if (setgroups(0, NULL) || setresgid(gid, gid, gid) || setresuid(uid, uid, uid)) _exit(126);
    uid_t r, e, s;
    if (getresuid(&r, &e, &s) || r != uid || e != uid || s != uid || setuid(0) == 0 || setgid(0) == 0) _exit(126);
    /* if the parent goes, so does this */
    prctl(PR_SET_PDEATHSIG, SIGKILL);
    if (getppid() != parent) _exit(126);
    umask(007);
    if (chdir(dir)) {
      fprintf(stderr, "photon-runas: can't open the folder %s: %s\n", dir, strerror(errno));
      _exit(126);
    }
    struct sigaction dfl;
    memset(&dfl, 0, sizeof dfl);
    dfl.sa_handler = SIG_DFL;
    for (size_t i = 0; i < sizeof FORWARDED / sizeof *FORWARDED; i++) sigaction(FORWARDED[i], &dfl, NULL);
    sigprocmask(SIG_SETMASK, &old, NULL);
    execvp(argv[0], argv);
    fprintf(stderr, "photon-runas: can't run %s: %s\n", argv[0], strerror(errno));
    _exit(127);
  }
  child = p;
  /* the parent: no root left, only enough to signal the program (effective uid = the person's) */
  if (setgroups(0, NULL) || setresgid(caller_gid, caller_gid, caller_gid) || setresuid(caller, uid, caller)) {
    kill(p, SIGKILL);
    die(4, "can't drop root%s", NULL);
  }
  /* the program holds its own input and output: let go of ours so the server sees it close */
  int null = open("/dev/null", O_RDWR | O_CLOEXEC);
  if (null >= 0) {
    dup2(null, 0);
    dup2(null, 1);
    dup2(null, 2);
    if (null > 2) close(null);
  }
  long maxfd = sysconf(_SC_OPEN_MAX);
  for (long fd = 3; fd < (maxfd > 0 && maxfd < 65536 ? maxfd : 65536); fd++) close((int)fd);
  sigprocmask(SIG_SETMASK, &old, NULL);

  int st;
  while (waitpid(p, &st, 0) < 0)
    if (errno != EINTR) return 1;
  if (WIFEXITED(st)) return WEXITSTATUS(st);
  if (WIFSIGNALED(st)) {
    int sig = WTERMSIG(st);
    signal(sig, SIG_DFL);
    sigset_t one;
    sigemptyset(&one);
    sigaddset(&one, sig);
    sigprocmask(SIG_UNBLOCK, &one, NULL);
    raise(sig);
    return 128 + sig;
  }
  return 1;
}

int main(int argc, char **argv) {
  if (argc < 2) die(2, "usage: photon-runas check | setup <uid> <name> | exec <uid> <dir> <program> [args...]%s", NULL);
  read_conf();
  check_caller();
  if (!strcmp(argv[1], "check") && argc == 2) return cmd_check();
  if (!strcmp(argv[1], "setup") && argc == 4) return cmd_setup(argv[2], argv[3]);
  if (!strcmp(argv[1], "exec") && argc >= 5) return cmd_exec(argv[2], argv[3], argv + 4);
  die(2, "usage: photon-runas check | setup <uid> <name> | exec <uid> <dir> <program> [args...]%s", NULL);
  return 2;
}
