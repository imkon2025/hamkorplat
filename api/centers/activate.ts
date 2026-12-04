import {
  activateCenterWithCode,
  verifyAdminOrSuperFromAuthHeader,
} from '../../server/centerSecurity.ts';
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
    const caller = await verifyAdminOrSuperFromAuthHeader(getAuthorizationHeader(req));
    const body = await readJsonBody<{ centerId?: string; code?: string }>(req);
    const result = await activateCenterWithCode(caller, {
      centerId: String(body?.centerId || ''),
      code: String(body?.code || ''),
    });
    sendJson(res, 200, result);
  } catch (err) {
    sendJson(res, getErrorStatus(err), { error: getErrorMessage(err) });
  }
}
