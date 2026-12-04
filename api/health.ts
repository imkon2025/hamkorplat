import { sendJson, type ApiRequest, type ApiResponse } from './_utils.ts';

export default async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
  if (req.method !== 'GET') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }
  sendJson(res, 200, {
    ok: true,
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
  });
}
