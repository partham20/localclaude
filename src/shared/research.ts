// Research mode: Claude searches widely, reads its sources and writes a cited report.

/** What goes to Claude for a message sent in research mode (you see only your own words). */
export function researchPrompt(question: string, artifacts: boolean): string {
  return [
    'Research mode is on for this message. Research it thoroughly before answering:',
    '- First list the sub-questions worth answering. Then search the web widely: several different searches (at least five when the topic allows), and read the most relevant pages in full with WebFetch rather than relying on search snippets.',
    '- Prefer primary and authoritative sources, note how recent each one is, cross-check important claims across sources, and say plainly where sources disagree or where evidence is thin.',
    '- Write a report: a short summary of the answer first, then sections, with numbered citations like [1] right after the claims they support, and a "Sources" list at the end giving each source\'s title and URL. Cite only pages you actually read.',
    artifacts
      ? '- Save the report as a Markdown artifact (create_artifact, type "markdown") titled after the topic, then reply with a few lines on what you found and the report\'s main caveats.'
      : '- Give the whole report in your reply.',
    '- If web search or fetching isn\'t available, say so first and answer from what you know, marking it as unverified.',
    '',
    'The question:',
    question
  ].join('\n')
}
