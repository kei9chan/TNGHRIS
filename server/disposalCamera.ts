import { pushClient } from './phonePush.js';
export default async function disposalCamera(req: any, res: any) {
  res.setHeader('Cache-Control', 'private, no-store');
  if (req.method !== 'POST')
    return res.status(405).json({ error: 'Use an authenticated branch connector POST.' });
  const token = String(req.headers.authorization || '').match(/^Bearer (dc1_[a-f0-9]{64})$/)?.[1];
  if (!token) return res.status(401).json({ error: 'Branch connector key required.' });
  if (!req.body || typeof req.body !== 'object' || JSON.stringify(req.body).length > 7000)
    return res.status(400).json({ error: 'Invalid event.' });
  const keys = new Set([
    'action',
    'unit_id',
    'exit_id',
    'camera',
    'event_id',
    'generation',
    'stream',
    'model',
    'kind',
    'captured',
    'until',
    'quality',
    'count',
    'clip'
  ]);
  if (Object.keys(req.body).some((k) => !keys.has(k)))
    return res.status(400).json({ error: 'Send only camera event metadata.' });
  try {
    const { data, error } = await pushClient().rpc('disposal_camera_ingest', {
      p_key: token,
      p: req.body
    });
    if (error) {
      const status =
        error.code === '42501'
          ? 403
          : error.code === '23505'
            ? 409
            : ['22023', '22P02', '22007', '22008', '22003'].includes(error.code)
              ? 422
              : 503;
      return res
        .status(status)
        .json({
          error:
            status === 403
              ? 'Connector access denied.'
              : status === 503
                ? 'Retry later.'
                : status === 409
                  ? 'Conflicting event ID.'
                  : 'Check event, generation and stream.'
        });
    }
    return res.status(200).json(data);
  } catch {
    return res.status(503).json({ error: 'Retry later.' });
  }
}
