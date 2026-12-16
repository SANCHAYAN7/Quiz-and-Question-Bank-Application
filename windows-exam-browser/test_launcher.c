#include <assert.h>
#include "launcher.c"

static const Wide *app;
static int has_window, remote, snapshot_error, first_error, launched;
static unsigned code;
static const Wide *message;
static Handle WIN snapshot(Dword flags,Dword pid) {
    (void)flags; (void)pid;
    return snapshot_error ? (Handle)(intptr_t)-1 : (Handle)1;
}
static int WIN first(Handle h,Process *p) {
    (void)h;
    if(first_error) return 0;
    p->pid=42;
    for(unsigned i=0;i<=length(app);++i) p->name[i]=app[i];
    return 1;
}
static int WIN next(Handle h,Process *p) { (void)h; (void)p; return 0; }
static int WIN session(Dword pid,Dword *s) { (void)pid; *s=1; return 1; }
static Dword WIN current(void) { return 11; }
static int WIN close_handle(Handle h) { (void)h; return 1; }
static Dword WIN environment(const Wide *name,Wide *out,Dword size) {
    (void)name;
    append(out,size,W("C:\\Fake"));
    return length(out);
}
static Dword WIN attributes(const Wide *p) { (void)p; return 0; }
static int WIN windows(int (WIN *fn)(Handle,intptr_t),intptr_t param) {
    if(has_window) fn((Handle)1,param);
    return 1;
}
static int WIN visible(Handle h) { (void)h; return 1; }
static Dword WIN owner(Handle h,Dword *pid) { (void)h; *pid=42; return 1; }
static int WIN dialog(Handle h,const Wide *text,const Wide *title,unsigned flags) {
    (void)h; (void)title; (void)flags;
    message=text;
    return 1;
}
static int WIN create(const Wide *exe,Wide *cmd,void *a,void *b,int c,Dword d,
                      void *e,const Wide *f,void *g,void *h) {
    (void)exe; (void)a; (void)b; (void)c; (void)d; (void)e; (void)f; (void)g; (void)h;
    const Wide *url=W("https://quiznexa-student.vercel.app/?kiosk=1#/sign-in --edge-kiosk-type=fullscreen");
    unsigned offset=length(cmd)-length(url);
    assert(equal(cmd+offset,url));
    launched=1;
    return 1;
}
static void WIN finish(unsigned value) { code=value; }
static int WIN dwm(Handle h,Dword a,void *b,Dword c) {
    (void)h; (void)a; (void)b; (void)c; return -1;
}
static Dword WIN last_error(void) { return first_error ? 5 : 18; }
static int WIN metrics(int index) { assert(index==0x1000); return remote; }

static void test(const Wide *name,int window,int rdp,int stop) {
    app=name; has_window=window; remote=rdp; launched=0; message=0;
    count=0; used=0; failed=0; reasons[0]=edge[0]=profile[0]=command[0]=0;
    entry();
    assert(code==(unsigned)stop);
    assert(launched==!stop);
    assert((message!=0)==stop);
}

int main(void) {
    const uintptr_t callbacks[]={
        (uintptr_t)snapshot,(uintptr_t)first,(uintptr_t)next,(uintptr_t)session,
        (uintptr_t)current,(uintptr_t)close_handle,(uintptr_t)environment,
        (uintptr_t)attributes,(uintptr_t)windows,(uintptr_t)visible,
        (uintptr_t)visible,(uintptr_t)owner,(uintptr_t)dialog,(uintptr_t)create,
        (uintptr_t)finish,(uintptr_t)dwm,0,(uintptr_t)last_error,(uintptr_t)metrics
    };
    for(unsigned i=0;i<sizeof(callbacks)/sizeof(*callbacks);++i) imports[2*i]=callbacks[i];
    test(W("SearchHost.exe"),1,0,0);
    test(W("explorer.exe"),1,0,0);
    test(W("NVIDIA Overlay.exe"),1,0,0);
    test(W("AsMonitorControl.exe"),1,0,0);
    test(W("AsHotplugCtrl.exe"),1,0,0);
    test(W("ChatGPT Classic.exe"),0,0,1);
    test(W("chrome.exe"),1,0,1);
    test(W("ANYDESK.EXE"),0,0,1);
    test(W("Claude.exe"),0,0,1);
    test(W("SearchHost.exe"),0,1,1);
    snapshot_error=1;
    test(W("SearchHost.exe"),0,0,1);
    snapshot_error=0; first_error=1;
    test(W("SearchHost.exe"),0,0,1);
}
