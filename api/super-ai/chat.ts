import {
  buildPlatformSnapshot,
  runSuperAdminAiChat,
  verifySuperAdminFromAuthHeader,
  type ChatTurnInput,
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
    const body = await readJsonBody<{
      message?: unknown;
      language?: unknown;
      history?: unknown;
    }>(req);

    const message = typeof body?.message === 'string' ? body.message.trim() : '';
    if (!message || message.length > 4000) {
      sendJson(res, 400, { error: 'Message is required (1-4000 characters).' });
      return;
    }

    const rawLang = body?.language;
    const language: 'tj' | 'ru' | 'en' =
      rawLang === 'ru' || rawLang === 'en' ? rawLang : 'tj';

    const history: ChatTurnInput[] = Array.isArray(body?.history)
      ? body.history
          .filter(
            (item): item is { role: 'user' | 'assistant'; content: string } =>
              typeof item === 'object' &&
              item !== null &&
              (item.role === 'user' || item.role === 'assistant') &&
              typeof item.content === 'string' &&
              item.content.trim().length > 0
          )
          .slice(-12)
          .map((item) => ({
            role: item.role,
            content: item.content.slice(0, 4000),
          }))
      : [];

    const snapshot = await buildPlatformSnapshot(admin.idToken);
    const response = await runSuperAdminAiChat({
      snapshot,
      message,
      language,
      history,
    });

    sendJson(res, 200, {
      response,
      snapshotGeneratedAt: snapshot.generatedAt,
    });
  } catch (err) {
    sendJson(res, getErrorStatus(err), { error: getErrorMessage(err) });
  }
}
