import { hashPasswordForSignedInUser } from '../../server/centerSecurity.ts';
import {
  getAuthorizationHeader,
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
    const body = await readJsonBody<{ password?: string }>(req);
    const result = await hashPasswordForSignedInUser(
      getAuthorizationHeader(req),
      String(body?.password || '')
    );
    sendJson(res, 200, result);
  } catch (err) {
    sendJson(res, getErrorStatus(err), { error: getErrorMessage(err) });
  }
}
