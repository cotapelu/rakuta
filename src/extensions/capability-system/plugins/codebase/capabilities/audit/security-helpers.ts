/** Security Audit helper functions. */

/** True when any token appears in a file's content. */
export function containsAny(content: string, tokens: string[]): boolean {
  return tokens.some((token) => content.includes(token));
}

/** True when a file looks like an HTTP server/handler. */
export function isWebServerFile(content: string): boolean {
  return (
    content.includes("req, res") ||
    content.includes("req, res, next") ||
    content.includes("app.get(") ||
    content.includes("app.post(") ||
    content.includes("router.get(") ||
    content.includes("router.post(") ||
    content.includes("res.send(") ||
    content.includes("res.json(") ||
    content.includes("express()") ||
    content.includes("fastify()")
  );
}
