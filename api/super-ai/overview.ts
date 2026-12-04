import { buildPlatformSnapshot, verifySuperAdminFromAuthHeader } from '../../server/superAiEngine.ts';
import {
  getAuthorizationHeader,
  getErrorMessage,
  getErrorStatus,
  sendJson,
  type ApiRequest,
  type ApiResponse,
} from '../_utils.ts';

export default async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
  if (req.method !== 'GET') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }
  try {
    const admin = await verifySuperAdminFromAuthHeader(getAuthorizationHeader(req));
    const snapshot = await buildPlatformSnapshot(admin.idToken);
    sendJson(res, 200, { snapshot });
  } catch (err) {
    sendJson(res, getErrorStatus(err), { error: getErrorMessage(err) });
  }
}
