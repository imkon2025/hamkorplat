import {
  recordCenterBillingUpdate,
  verifySuperAdminFromAuthHeader,
  type SubscriptionPlan,
} from '../../../server/superAiEngine.ts';
import {
  getAuthorizationHeader,
  getErrorMessage,
  getErrorStatus,
  readJsonBody,
  sendJson,
  type ApiRequest,
  type ApiResponse,
} from '../../_utils.ts';

export default async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }
  try {
    const admin = await verifySuperAdminFromAuthHeader(getAuthorizationHeader(req));
    const body = await readJsonBody<{
      centerId?: string;
      plan?: SubscriptionPlan;
      amount?: number;
      status?: 'paid' | 'pending' | 'overdue';
      kind?: 'payment' | 'invoice' | 'renewal' | 'upgrade';
      extendMonths?: number;
      note?: string;
    }>(req);

    const validStatus =
      body?.status === 'pending' || body?.status === 'overdue' ? body.status : 'paid';
    const validKind =
      body?.kind === 'invoice' || body?.kind === 'renewal' || body?.kind === 'upgrade'
        ? body.kind
        : 'payment';

    const result = await recordCenterBillingUpdate(admin, {
      centerId: String(body?.centerId || ''),
      plan: (body?.plan || 'basic') as SubscriptionPlan,
      amount: Number(body?.amount ?? 0),
      status: validStatus,
      kind: validKind,
      extendMonths: Number(body?.extendMonths ?? 1),
      note: typeof body?.note === 'string' ? body.note : '',
    });

    sendJson(res, 200, result);
  } catch (err) {
    sendJson(res, getErrorStatus(err), { error: getErrorMessage(err) });
  }
}
