import { recordLoginAttemptServer } from '../../server/centerSecurity.ts';
import {
  getErrorMessage,
  getErrorStatus,
  readJsonBody,
  sendJson,
  type ApiRequest,
  type ApiResponse,
} from '../_utils.ts';

export default async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }
  try {
    const body = await readJsonBody<{ email?: string; success?: boolean }>(req);
    const result = await recordLoginAttemptServer(
      String(body?.email || ''),
      Boolean(body?.success)
    );
    sendJson(res, 200, result);
  } catch (err) {
    sendJson(res, getErrorStatus(err), { error: getErrorMessage(err) });
  }
}
