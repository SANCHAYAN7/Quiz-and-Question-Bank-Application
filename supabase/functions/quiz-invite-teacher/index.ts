const site = 'https://quiznexa-five.vercel.app';
const allowedHeaders = 'authorization, apikey, content-type, x-client-info';
const cors = {'Access-Control-Allow-Origin':site,'Access-Control-Allow-Headers':allowedHeaders,'Access-Control-Allow-Methods':'POST, OPTIONS','Vary':'Origin'};
function respond(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), {status,headers:{...cors,'Content-Type':'application/json','Cache-Control':'no-store'}});
}
async function handleRequest(request: Request) {
  if (request.method === 'OPTIONS') return new Response(null,{status:204,headers:cors});
  if (request.method !== 'POST') return respond(405,{message:'Use POST.'});
  const authorization = request.headers.get('authorization');
  if (!authorization?.startsWith('Bearer ')) return respond(401,{message:'Sign in first.'});
  const url = Deno.env.get('SUPABASE_URL');
  const anon = Deno.env.get('SUPABASE_ANON_KEY');
  const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !anon || !service) return respond(503,{message:'Invitations are unavailable.'});
  try {
    const access = await fetch(url+'/rest/v1/rpc/quiz_college_access',{
      method:'POST',headers:{apikey:anon,authorization,'Content-Type':'application/json'},body:'{}',
    });
    if (!access.ok || (await access.json())?.platform_admin !== true) {
      return respond(403,{message:'A verified platform admin session is required.'});
    }
    const body = await request.json();
    const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return respond(400,{message:'Enter a valid teacher email.'});
    }
    const inviteURL = new URL(url+'/auth/v1/invite');
    const teacherSite = request.headers.get('Origin') === 'https://quiznexa-admin.vercel.app'
      ? 'https://quiznexa-teacher.vercel.app' : site;
    inviteURL.searchParams.set('redirect_to',teacherSite+'/');
    const invite = await fetch(inviteURL,{
      method:'POST',headers:{apikey:service,authorization:'Bearer '+service,'Content-Type':'application/json'},
      body:JSON.stringify({email}),
    });
    if (!invite.ok) return respond(invite.status===429?429:400,{message:'The invitation could not be sent. Check whether the email is already registered or try again later.'});
    return respond(200,{message:'Invitation sent. Assign the teacher after they verify their email.'});
  } catch {
    return respond(503,{message:'Invitations are temporarily unavailable.'});
  }
}

const portalOrigins = new Set(["https://quiznexa-five.vercel.app","https://quiznexa-admin.vercel.app"]);
Deno.serve(async request => {
  const response = await handleRequest(request);
  const origin = request.headers.get('Origin');
  const headers = new Headers(response.headers);
  headers.delete('Access-Control-Allow-Origin');
  if (origin && portalOrigins.has(origin)) headers.set('Access-Control-Allow-Origin',origin);
  headers.set('Vary','Origin');
  return new Response(response.body,{status:response.status,statusText:response.statusText,headers});
});
