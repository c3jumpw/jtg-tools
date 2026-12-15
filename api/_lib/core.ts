// api/_lib/core.ts
//
// MKC Core's intake door (frontrow-manager/api/core-intake.js), for the CRM's
// web-form intake once the CRM lists live in MKC Core.
//
// MKC_CORE_INTAKE_KEY is made in MKC Core (Admin Console → MKC Core →
// Connections) and pasted into this Vercel project; MKC_CORE_URL defaults to
// https://core.mkcworkspace.com. Without the key nothing changes: the intake
// writes to ClickUp as before.
//
// Answers:
//   { used: true, result }   MKC Core did the CRM part (result is the CRM's
//                            own answer shape, plus via: 'mkc-core')
//   { used: false }          not set up, or the CRM lists still live in
//                            ClickUp (409 code 'clickup'): write to ClickUp
//   { used: false, error }   MKC Core failed: write to ClickUp, so nothing is
//                            lost (MKC Core lists the ClickUp write as a
//                            ClickUp edit to bring in)

export type CoreAnswer = { used: boolean; result?: any; error?: string };

export async function coreIntake(payload: Record<string, unknown>): Promise<CoreAnswer> {
  const key = (process.env.MKC_CORE_INTAKE_KEY || '').trim();
  if (!key) return { used: false };
  const base = (process.env.MKC_CORE_URL || 'https://core.mkcworkspace.com').replace(/\/+$/, '');
  try {
    const res = await fetch(`${base}/api/core-intake`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data: any = await res.json().catch(() => ({}));
    if (res.ok && data && data.ok) return { used: true, result: data };
    if (res.status === 409 && data && data.code === 'clickup') return { used: false };
    return { used: false, error: String((data && data.error) || `MKC Core answered ${res.status}`) };
  } catch {
    return { used: false, error: 'MKC Core could not be reached.' };
  }
}
