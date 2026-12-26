const adminOrigin = 'https://quiznexa-admin.vercel.app';
const teacherOrigin = 'https://quiznexa-teacher.vercel.app';
const legacyOrigin = 'https://quiznexa-five.vercel.app';
const origins = new Set([adminOrigin,teacherOrigin,legacyOrigin]);
const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

Deno.serve(async request => {
  const origin = request.headers.get('Origin') || '';
  const cors: Record<string,string> = {
    'Access-Control-Allow-Headers':'authorization, apikey, content-type, x-client-info',
    'Access-Control-Allow-Methods':'POST, OPTIONS',
    'Cache-Control':'no-store','Vary':'Origin',
  };
  if (origins.has(origin)) cors['Access-Control-Allow-Origin']=origin;
  function reply(status: number,message: string,fields: Record<string,unknown> = {}) {
    return Response.json({message,...fields},{status,headers:cors});
  }
  if (request.method==='OPTIONS') return new Response(null,{status:204,headers:cors});
  if (request.method!=='POST') return reply(405,'Use POST.');
  const authorization=request.headers.get('Authorization');
  if (!authorization?.startsWith('Bearer ')) return reply(401,'Sign in first.');
  const base=Deno.env.get('SUPABASE_URL');
  const anon=Deno.env.get('SUPABASE_ANON_KEY');
  const service=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!base||!anon||!service) return reply(503,'Password recovery is unavailable.');
  const caller={apikey:anon,authorization,'Content-Type':'application/json'};
  const elevated={apikey:service,authorization:'Bearer '+service,'Content-Type':'application/json'};
  const rpc=async (name: string,body: Record<string,unknown>)=>fetch(base+'/rest/v1/rpc/'+name,{
    method:'POST',headers:caller,body:JSON.stringify(body),
  });
  try {
    const payload=await request.json();
    const {action,college_id,user_id}=payload;
    if (action==='admin-set-password') {
      const {password,password_confirmation}=payload;
      if (typeof user_id!=='string'||!uuid.test(user_id) ||
          (college_id!==null&&(typeof college_id!=='string'||!uuid.test(college_id)))) {
        return reply(400,'Select a valid account.');
      }
      if (typeof password!=='string'||password.length<12||new TextEncoder().encode(password).length>72||
          password.trim().length<12||password!==password_confirmation) {
        return reply(400,'Enter matching passwords with at least 12 characters and at most 72 UTF-8 bytes.');
      }
      const access=await rpc('quiz_college_access',{});
      if (!access.ok||(await access.json())?.platform_admin!==true) {
        return reply(403,'A verified platform administrator is required.');
      }
      const identity=await fetch(base+'/auth/v1/user',{headers:caller});
      if (!identity.ok) return reply(403,'Sign in again to verify your session.');
      const actor=await identity.json();
      if (!actor?.id||actor.id===user_id) return reply(403,'Use account security to change your own password.');

      // Resolve the target through the same permissions as the Admin directories.
      let targetRole = 'student';
      const students=await rpc('quiz_platform_student_directory',{});
      if (!students.ok) return reply(503,'The student directory could not be verified.');
      const rows=await students.json();
      const student=Array.isArray(rows)&&rows.some(row=>row.uid===user_id&&row.verified_student===true&&
        (row.college_id??null)===college_id&&row.membership_active!==false);
      if (!student) {
        if (!college_id) return reply(404,'Eligible account not found.');
        const list=await rpc('quiz_platform_manage',{p_action:'list'});
        if (!list.ok) return reply(503,'The teacher directory could not be verified.');
        const {teachers}=await list.json();
        if (!Array.isArray(teachers)||!teachers.some(row=>row.user_id===user_id&&
            row.college_id===college_id&&row.active===true)) return reply(404,'Eligible account not found.');
        targetRole = 'teacher';
      }
      // A user can also have a teacher membership. Never reset a platform
      // administrator through this directory workflow.
      const protectedTarget=await fetch(base+'/rest/v1/quiz_platform_admins?select=user_id&user_id=eq.'+user_id,
        {headers:elevated});
      if (!protectedTarget.ok) return reply(503,'Account protection could not be verified.');
      const protectedRows=await protectedTarget.json();
      if (!Array.isArray(protectedRows)) return reply(503,'Account protection could not be verified.');
      if (protectedRows.length) return reply(403,'Use account security for platform administrator accounts.');

      const updated=await fetch(base+'/auth/v1/admin/users/'+user_id,{
        method:'PUT',headers:elevated,body:JSON.stringify({password}),
      });
      if (!updated.ok) return reply(502,'The password was not changed. Check the password policy and retry.');
      console.info(JSON.stringify({event:'admin_password_changed',actor_id:actor.id,target_id:user_id,target_role:targetRole}));
      return reply(200,'Password updated.');
    }
    if (typeof college_id!=='string'||typeof user_id!=='string'||!uuid.test(college_id)||!uuid.test(user_id)) {
      return reply(400,'Select a valid account and college.');
    }
    if (action==='teacher-recovery') {
      const list=await rpc('quiz_platform_manage',{p_action:'list'});
      if (!list.ok) return reply(403,'A verified platform administrator is required.');
      const {teachers}=await list.json();
      const teacher=teachers.find((entry: {college_id:string;user_id:string;active:boolean})=>
        entry.college_id===college_id&&entry.user_id===user_id&&entry.active);
      if (!teacher?.email) return reply(404,'Active teacher membership not found.');
      const endpoint=new URL(base+'/auth/v1/recover');
      endpoint.searchParams.set('redirect_to',teacherOrigin);
      const sent=await fetch(endpoint,{
        method:'POST',headers:elevated,body:JSON.stringify({email:teacher.email}),
      });
      if (sent.status===429) return reply(429,'Email rate limit reached. Wait before retrying.');
      if (!sent.ok) return reply(502,'Supabase could not send a recovery email.');
      return reply(200,'Recovery email requested.');
    }
    if (action!=='student-reset') return reply(400,'Unknown password action.');
    const access=await rpc('quiz_college_access',{});
    if (!access.ok) return reply(403,'College access could not be verified.');
    const {memberships}=await access.json();
    if (!memberships?.some((entry: {college_id:string;role:string})=>entry.college_id===college_id&&entry.role==='teacher')) {
      return reply(403,'You must be an active teacher at this college.');
    }
    // This RPC independently checks the teacher membership and AAL2.
    const list=await rpc('quiz_college_roster',{p_action:'list',p_college_id:college_id});
    if (!list.ok) return reply(403,'A verified teacher session for this college is required.');
    const students=await list.json();
    if (!students.some((entry: {user_id:string;active:boolean})=>entry.user_id===user_id&&entry.active)) {
      return reply(404,'Active student membership not found.');
    }
    const bytes=crypto.getRandomValues(new Uint8Array(18));
    const password=btoa(String.fromCharCode(...bytes))+'aA1!';
    const updated=await fetch(base+'/auth/v1/admin/users/'+user_id,{
      method:'PUT',headers:elevated,body:JSON.stringify({password}),
    });
    if (!updated.ok) return reply(502,'Supabase could not reset the student password.');
    return reply(200,'Student password reset.',{temporary_password:password});
  } catch {
    return reply(400,'Could not process the password request.');
  }
});
