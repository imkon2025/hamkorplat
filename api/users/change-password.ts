import {
  changeOrResetUserPassword,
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
    const body = await readJsonBody<{
      targetUid?: string;
      newPassword?: string;
      mustChangePassword?: boolean;
    }>(req);
    const result = await changeOrResetUserPassword(caller, {
      targetUid: String(body?.targetUid || ''),
      newPassword: typeof body?.newPassword === 'string' ? body.newPassword : '',
      mustChangePassword: body?.mustChangePassword,
    });
    sendJson(res, 200, result);
  } catch (err) {
    sendJson(res, getErrorStatus(err), { error: getErrorMessage(err) });
  }
}
