const origin = 'https://quiznexa-five.vercel.app';
const headers = {
  'Access-Control-Allow-Origin': origin,
  'Access-Control-Allow-Headers': 'authorization,apikey,content-type,x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control':'no-store',
};
function reply(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body),{status,headers:{...headers,'Content-Type':'application/json'}});
}
async function handleRequest(request: Request) {
  if (request.method === 'OPTIONS') return new Response(null,{status:204,headers});
  if (request.method !== 'POST') return reply(405,{message:'Use POST.'});
  const authorization=request.headers.get('authorization');
  const base=Deno.env.get('SUPABASE_URL');
  const anon=Deno.env.get('SUPABASE_ANON_KEY');
  const service=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!authorization?.startsWith('Bearer ')) return reply(401,{message:'Sign in first.'});
  if (!base || !anon || !service) return reply(503,{message:'Student setup is unavailable.'});
  try {
    const body=await request.json();
    const text=(key: string)=>typeof body?.[key]==='string'?body[key].trim():'';
    const college=text('college_id'),email=text('email').toLowerCase(),name=text('name');
    const roll=text('roll'),universityRoll=text('university_roll');
    if (!/^[a-z]+\d+@quiznexa\.ai$/.test(email)||email.length>120||!name||name.length>120||
        !roll||roll.length>40||universityRoll.length>50) {
      return reply(400,{message:'Enter a name-and-roll Quiznexa ID, student name and class roll.'});
    }
    const callerHeaders={apikey:anon,authorization,'Content-Type':'application/json'};
    const checked=await fetch(base+'/rest/v1/rpc/quiz_college_roster',{
      method:'POST',headers:callerHeaders,body:JSON.stringify({p_action:'list',p_college_id:college}),
    });
    if (!checked.ok) return reply(403,{message:'A verified teacher session for this college is required.'});
    const accountResponse=await fetch(base+'/auth/v1/user',{headers:callerHeaders});
    if (!accountResponse.ok) return reply(401,{message:'Sign in again.'});
    const account=await accountResponse.json();
    const accessResponse=await fetch(base+'/rest/v1/rpc/quiz_college_access',{
      method:'POST',headers:callerHeaders,body:'{}',
    });
    if (!accessResponse.ok) return reply(403,{message:'Could not verify college membership.'});
    const access=await accessResponse.json();
    if (!access?.memberships?.some((m: {college_id: string;role: string})=>m.college_id===college&&m.role==='teacher')) {
      return reply(403,{message:'You must teach at this college.'});
    }
    const random=crypto.getRandomValues(new Uint8Array(18));
    const password=btoa(String.fromCharCode(...random))+'aA1!';
    const created=await fetch(base+'/auth/v1/admin/users',{
      method:'POST',
      headers:{apikey:service,authorization:'Bearer '+service,'Content-Type':'application/json'},
      body:JSON.stringify({
        email,password,email_confirm:true,app_metadata:{role:'student',quiz_college_enrollment:{
          actor_id:account.id,college_id:college,name,roll,university_roll:universityRoll||null,
        }},
      }),
    });
    if (!created.ok) return reply(400,{message:'Could not create the student. Check that the login ID is unique.'});
    return reply(201,{email,temporary_password:password});
  } catch {
    return reply(400,{message:'Could not process the student details.'});
  }
}

const portalOrigins = new Set(["https://quiznexa-five.vercel.app","https://quiznexa-teacher.vercel.app"]);
Deno.serve(async request => {
  const response = await handleRequest(request);
  const origin = request.headers.get('Origin');
  const headers = new Headers(response.headers);
  headers.delete('Access-Control-Allow-Origin');
  if (origin && portalOrigins.has(origin)) headers.set('Access-Control-Allow-Origin',origin);
  headers.set('Vary','Origin');
  return new Response(response.body,{status:response.status,statusText:response.statusText,headers});
});
