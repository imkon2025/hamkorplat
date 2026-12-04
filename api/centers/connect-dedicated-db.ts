import {
  connectDedicatedDbForCenter,
  verifySuperAdminFromAuthHeader,
  type DedicatedDbTestInput,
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
    const admin = await verifySuperAdminFromAuthHeader(getAuthorizationHeader(req));
    const body = await readJsonBody<{
      centerId?: string;
      dedicatedConfig?: DedicatedDbTestInput;
    }>(req);
    const result = await connectDedicatedDbForCenter(admin, {
      centerId: String(body?.centerId || ''),
      dedicatedConfig: body?.dedicatedConfig || { projectId: '' },
    });
    sendJson(res, 200, result);
  } catch (err) {
    sendJson(res, getErrorStatus(err), { error: getErrorMessage(err) });
  }
}
