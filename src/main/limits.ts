/**
 * Project knowledge up to this many characters (about 20,000 tokens) goes into every turn in full;
 * beyond it, Claude searches it instead (it rides along with every turn, so more costs usage and context).
 */
export const PROJECT_KNOWLEDGE_LIMIT_CHARS = 80_000
