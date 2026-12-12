/** Contract of the unmodified Westmarch runner. */
export function signVerdict(
  report: { job: object; verdict: object; gitSha: string; gitAuthor: string; commitSha?: string },
  pem: string
): { record: object; signature: string; publicKey: string }
