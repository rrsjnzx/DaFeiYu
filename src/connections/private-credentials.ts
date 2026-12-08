// Recognizable credentials must stay out of archive cards and peer handoffs.
export const containsPrivateCredential=(text:string)=>/sk-[a-zA-Z0-9_-]{12,}|Bearer\s+[a-zA-Z0-9._-]{20,}|(?:SESSDATA|bili_jct|access_token|api_key)\s*[:=]/i.test(text);
