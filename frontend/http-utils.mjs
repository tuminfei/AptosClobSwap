function upstreamMessage(text, fallback) {
  if (/anonymous IP rate limit exceeded/i.test(text)) {
    return "Aptos Devnet RPC rate limit reached. Wait for the rate-limit window to reset.";
  }
  return text.trim() || fallback;
}

export async function readJsonResponse(response, fallback = "Request failed") {
  const text = await response.text();
  let body = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      if (response.ok) throw new Error(`${fallback}: server returned invalid JSON`);
    }
  }

  if (!response.ok) {
    throw new Error(body?.error?.message ?? upstreamMessage(text, `${fallback} (${response.status})`));
  }
  if (body === null) throw new Error(`${fallback}: server returned an empty response`);
  return body;
}
