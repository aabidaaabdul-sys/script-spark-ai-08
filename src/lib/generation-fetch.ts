/** Guest creative requests never initialize a backend session or send saved credentials. */
export async function generationFetch(url: string, init: RequestInit): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.delete("Authorization");
  return fetch(url, { ...init, headers, credentials: "omit" });
}
