import { ConnectionError, ReadTransport, id, limit, object, parseJson } from './http.ts';

export type BiliCredential = { sessdata: string; dedeuserid: string; bili_jct?: string; buvid3?: string; buvid4?: string };
export type BiliOptions = { maxRequests?: number; fetcher?: typeof fetch };
const API = 'https://api.bilibili.com';
const IM = 'https://api.vc.bilibili.com';
const SYSTEM = 'https://message.bilibili.com';

function cookie(credentials: BiliCredential): string {
  const fields = { SESSDATA: credentials.sessdata, DedeUserID: id(credentials.dedeuserid),
    bili_jct: credentials.bili_jct, buvid3: credentials.buvid3, buvid4: credentials.buvid4 };
  if (!credentials.sessdata) throw new ConnectionError('login_required');
  return Object.entries(fields).filter(([, v]) => v).map(([k, v]) => {
    if (typeof v !== 'string' || /[\x00-\x20\x7f;]/.test(v)) throw new ConnectionError('invalid_credential');
    return `${k}=${v}`;
  }).join('; ');
}

function text(value: unknown): string | null { return typeof value === 'string' ? value : null; }
function optionalId(value: unknown): string | null { return value == null ? null : id(value); }
function messageText(raw: any): string | null {
  if (raw.msg_type !== 1 || typeof raw.content !== 'string') return null;
  try { return text(object(parseJson(raw.content)).content); } catch { return null; }
}

// No write/ack endpoint is included. The current user authorization is read-only.
export class BilibiliConnection {
  #http: ReadTransport;
  #accountId: string;
  constructor(credential: BiliCredential, options: BiliOptions = {}) {
    this.#accountId = id(credential.dedeuserid);
    this.#http = new ReadTransport({ origins: [API, IM, SYSTEM], ...options,
      headers: { Cookie: cookie(credential), Referer: 'https://message.bilibili.com/' } });
  }
  get usage() { return this.#http.usage; }
  stop() { this.#http.stop(); }
  async #get(origin: string, path: string, params: Record<string, string> = {}) {
    const url = new URL(path, origin);
    url.search = new URLSearchParams(params).toString();
    const response = await this.#http.json(url);
    if (response.code !== 0) throw new ConnectionError(`bilibili_${typeof response.code === 'number' ? response.code : 'bad_status'}`);
    return response.data;
  }
  async identity() {
    const data = object(await this.#get(API, '/x/web-interface/nav'));
    if (!data.isLogin) throw new ConnectionError('login_required');
    if (id(data.mid) !== this.#accountId) throw new ConnectionError('account_mismatch');
    return { accountId: this.#accountId, displayName: text(data.uname) };
  }
  async video(bvid: string) {
    if (!/^BV[0-9A-Za-z]{10}$/.test(bvid)) throw new ConnectionError('invalid_bvid');
    const data = object(await this.#get(API, '/x/web-interface/view', { bvid }));
    if (data.bvid !== bvid) throw new ConnectionError('video_mismatch');
    return { bvid, title: text(data.title), authorId: id(object(data.owner).mid), durationSeconds: data.duration };
  }
  async unread() {
    const data = object(await this.#get(API, '/x/msgfeed/unread'));
    return { reply: data.reply, at: data.at, like: data.like, system: data.sys_msg };
  }
  async conversations(count = 5) {
    limit(count);
    const data = object(await this.#get(IM, '/session_svr/v1/session_svr/get_sessions', {
      session_type: '1', group_fold: '1', unfollow_fold: '0', sort_rule: '2', build: '0', mobi_app: 'web',
    }));
    if (!Array.isArray(data.session_list)) throw new ConnectionError('unexpected_schema');
    return data.session_list.slice(0, count).map((entry: any) => ({
      accountId: this.#accountId, peerId: id(entry.talker_id), unread: entry.unread_count,
      lastMessageId: entry.last_msg ? id(entry.last_msg.msg_key) : null,
    }));
  }
  async messages(peerId: string, count = 5) {
    id(peerId); limit(count);
    const data = object(await this.#get(IM, '/svr_sync/v1/svr_sync/fetch_session_msgs', {
      talker_id: peerId, session_type: '1', size: String(count), build: '0', mobi_app: 'web',
    }));
    if (!Array.isArray(data.messages)) throw new ConnectionError('unexpected_schema');
    return { markedRead: false, items: data.messages.slice(0, count).map((raw: any) => {
      const senderId = id(raw.sender_uid);
      const receiverId = id(raw.receiver_id);
      if (!((senderId === peerId && receiverId === this.#accountId) ||
        (senderId === this.#accountId && receiverId === peerId))) throw new ConnectionError('conversation_mismatch');
      return { source: 'bilibili' as const, accountId: this.#accountId, conversationId: `dm:${peerId}`,
        eventId: id(raw.msg_key), senderId, timestamp: raw.timestamp, sequence: id(raw.msg_seqno),
        kind: raw.msg_type, text: messageText(raw), untrusted: true };
    }) };
  }
  async notices(kind: 'reply' | 'at' | 'like', count = 5) {
    if (!['reply', 'at', 'like'].includes(kind)) throw new ConnectionError('invalid_notice_kind');
    limit(count);
    const data = object(await this.#get(API, `/x/msgfeed/${kind}`, { ps: String(count) }));
    const page = kind === 'like' ? object(data.total) : data;
    if (!Array.isArray(page.items)) throw new ConnectionError('unexpected_schema');
    return { mayAffectUnread: true, items: page.items.slice(0, count).map((raw: any) => {
      const item = object(raw.item);
      return { source: 'bilibili', accountId: this.#accountId, eventId: id(raw.id), kind,
        text: text(item.source_content) ?? text(item.title), untrusted: true,
        target: { business: item.business_id, objectId: optionalId(item.subject_id),
          commentId: optionalId(item.source_id), rootId: optionalId(item.root_id) } };
    }) };
  }
  async systemNotices(count = 5) {
    limit(count);
    const data = object(await this.#get(SYSTEM, '/x/sys-msg/query_user_notify', { page_size: String(count) }));
    // The platform returns data:{} for an empty inbox (observed 2026-10-23).
    const rows = Object.keys(data).length === 0 ? [] : data.system_notify_list;
    if (!Array.isArray(rows)) throw new ConnectionError('unexpected_schema');
    return rows.slice(0, count).map((raw: any) => ({ source: 'bilibili', accountId: this.#accountId,
      eventId: id(raw.id), timestamp: raw.time_at, title: text(raw.title), text: text(raw.content), untrusted: true }));
  }
}
