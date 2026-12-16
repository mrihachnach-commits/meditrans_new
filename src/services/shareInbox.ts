/** v12.19: trạng thái nhận / từ chối tài liệu được chia sẻ (lưu trên máy chủ, đồng bộ mọi thiết bị) */
import { auth } from '../firebase';
import { readApiJson } from '../lib/apiError';

export type ShareAck = { s: 'accepted' | 'declined'; at: number; copyId?: string };
export const shareKey = (ownerId: string | undefined, docId: string) => `${ownerId || 'x'}_${docId}`.replace(/[^A-Za-z0-9_-]/g, '-').slice(0, 200);

async function call(body: any) {
  const token = await auth.currentUser?.getIdToken();
  if (!token) throw new Error('Hãy đăng nhập.');
  const r = await fetch('/api/site', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ type: 'shareinbox', ...body }) });
  return readApiJson(r);
}
export async function getShareInbox(owners: string[]): Promise<{ acks: Record<string, ShareAck>; owners: Record<string, { name: string; email: string }> }> {
  const j = await call({ op: 'get', owners });
  return { acks: j.acks || {}, owners: j.owners || {} };
}
export const ackShare = (docKey: string, status: 'accepted' | 'declined', copyId?: string) => call({ op: 'ack', docKey, status, copyId });
