import {
  executeSuperAdminAction,
  verifySuperAdminFromAuthHeader,
  type ExecuteActionRequest,
} from '../../server/superAiEngine.ts';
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
    const body = await readJsonBody<ExecuteActionRequest>(req);
    if (!body || typeof body !== 'object') {
      sendJson(res, 400, { error: 'Invalid request payload.' });
      return;
    }
    const result = await executeSuperAdminAction(admin, body);
    sendJson(res, 200, result);
  } catch (err) {
    sendJson(res, getErrorStatus(err), { error: getErrorMessage(err) });
  }
}
