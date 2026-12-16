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
    const sendExisting=body?.action==='send-existing-login';
    const mappedPassword=typeof body?.password==='string'?body.password:'';
    if(mappedPassword && (mappedPassword.length<6||new TextEncoder().encode(mappedPassword).length>72||/[\r\n]/.test(mappedPassword))){
      return reply(400,{message:'Check the mapped password length and characters.'});
    }
    const collegeEmail=text('college_email').toLowerCase();
    if(collegeEmail && (collegeEmail.length>254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(collegeEmail) || collegeEmail.endsWith('@quiznexa.ai'))){
      return reply(400,{message:'Enter the student’s separate college email address.'});
    }
    if (!/^[a-z]+\d+@quiznexa\.ai$/.test(email)||email.length>120||
        (!sendExisting&&(!name||name.length>120||!roll||roll.length>40||universityRoll.length>50))||
        (sendExisting&&(!collegeEmail||!mappedPassword))) {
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
    const mailKey=Deno.env.get('QUIZNEXA_RESEND_API_KEY');
    const sender=Deno.env.get('QUIZNEXA_ONBOARDING_FROM');
    if(collegeEmail&&(!mailKey||!sender))return reply(503,{message:'Student onboarding email is not configured. Contact Platform Admin.'});
    const elevated={apikey:service,authorization:'Bearer '+service,'Content-Type':'application/json'};
    if(sendExisting){
      const checkedPassword=await fetch(base+'/rest/v1/rpc/quiz_verify_mapped_student_login',{
        method:'POST',headers:elevated,body:JSON.stringify({
          p_teacher_id:account.id,p_college_id:college,p_login:email,p_recipient:collegeEmail,p_password:mappedPassword,
        }),
      });
      if(!checkedPassword.ok||await checkedPassword.json()!==true){
        return reply(422,{message:'The workbook does not match the active account and college email on record.'});
      }
      if(!await sendStudentLogin({mailKey:mailKey!,sender:sender!,email,collegeEmail,password:mappedPassword})){
        return reply(502,{message:'The email provider could not accept this message.'});
      }
      return reply(200,{email,email_delivery:'queued'});
    }
    const random=crypto.getRandomValues(new Uint8Array(18));
    const password=mappedPassword||btoa(String.fromCharCode(...random))+'aA1!';
    const created=await fetch(base+'/auth/v1/admin/users',{
      method:'POST',
      headers:{apikey:service,authorization:'Bearer '+service,'Content-Type':'application/json'},
      body:JSON.stringify({
        email,password,email_confirm:true,app_metadata:{role:'student',quiz_college_enrollment:{
          actor_id:account.id,college_id:college,name,roll,university_roll:universityRoll||null,college_email:collegeEmail||null,
        }},
      }),
    });
    if (!created.ok) return reply(400,{message:'Could not create the student. Check that the login ID is unique.'});
    if(!collegeEmail)return reply(201,{email,temporary_password:password});
    const result=await sendStudentLogin({mailKey:mailKey!,sender:sender!,email,collegeEmail,password});
    return reply(201,{email,email_delivery:result?'queued':'failed'});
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

async function sendStudentLogin({mailKey,sender,email,collegeEmail,password}: {
  mailKey:string;sender:string;email:string;collegeEmail:string;password:string;
}) {
  try {
    const result=await fetch('https://api.resend.com/emails',{
      method:'POST',headers:{authorization:'Bearer '+mailKey,'Content-Type':'application/json'},
      body:JSON.stringify({
        from:sender,to:[collegeEmail],subject:'Your Quiznexa student login',
        text:[
          'Sign in at https://quiznexa-student.vercel.app/',
          'Quiznexa login ID: '+email,
          'Password: '+password,
          'Keep these details private. Contact your teacher if you did not expect this message.',
        ].join('\n\n'),
      }),
    });
    return result.ok;
  } catch {return false;}
}
