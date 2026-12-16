#include <stdint.h>
#include <stddef.h>

#define WIN __attribute__((ms_abi))
typedef void *Handle;
typedef uint32_t Dword;
typedef uint16_t Wide;

volatile uintptr_t imports[1024] __attribute__((section(".qimp"))) = {1};
unsigned char icon_resource[8192] __attribute__((section(".qres"))) = {1};
#define API(index, type, ...) ((type (WIN *)(__VA_ARGS__))imports[2*(index)])
#define W(text) ((const Wide *)u##text)

typedef struct {
    Dword size, usage, pid;
    uintptr_t heap;
    Dword module, threads, parent;
    int32_t priority;
    Dword flags;
    Wide name[260];
} Process;

static Process processes[4096];
static unsigned count;
static int failed;
static Dword own_session;
static Wide reasons[768];
static unsigned used;
static Wide edge[1024], profile[1024], command[4096];

static unsigned length(const Wide *s) {
    unsigned n = 0;
    while (s[n]) ++n;
    return n;
}
static int equal(const Wide *a, const Wide *b) {
    while (*a && *b) {
        Wide x=*a++, y=*b++;
        if (x >= 'A' && x <= 'Z') x += 32;
        if (y >= 'A' && y <= 'Z') y += 32;
        if (x != y) return 0;
    }
    return *a == *b;
}
static int append(Wide *out, unsigned capacity, const Wide *s) {
    unsigned n=length(out), m=length(s);
    if (n+m >= capacity) return 0;
    for (unsigned i=0; i<=m; ++i) out[n+i]=s[i];
    return 1;
}
static void record(const Wide *name) {
    failed=1;
    if (used+length(name)+4 >= 768) return;
    for (unsigned start=0, end=0; start<used; start=end) {
        while (end<used && reasons[end]!='\n') ++end;
        unsigned n=length(name);
        if (end-start==n) {
            unsigned i=0;
            while(i<n && reasons[start+i]==name[i]) ++i;
            if (i==n) return;
        }
        ++end;
        if (end>=used) break;
    }
    append(reasons,768,name);
    append(reasons,768,W("\n"));
    used=length(reasons);
}
static int matches(const Wide *name, const Wide *const *list) {
    for (; *list; ++list) if (equal(name,*list)) return 1;
    return 0;
}
static const Wide *const blocked[] = {
    W("AnyDesk.exe"),W("TeamViewer.exe"),W("RustDesk.exe"),W("tvnserver.exe"),
    W("winvnc.exe"),W("vncserver.exe"),W("remoting_host.exe"),W("parsecd.exe"),
    W("QuickAssist.exe"),W("msra.exe"),W("mstsc.exe"),W("obs64.exe"),W("obs32.exe"),
    W("ChatGPT.exe"),W("ChatGPT Classic.exe"),W("Claude.exe"),W("Perplexity.exe"),W("Copilot.exe"),
    W("LM Studio.exe"),W("ollama.exe"),W("Cursor.exe"),W("AutoHotkey.exe"),
    W("AutoHotkey64.exe"),W("AutoHotkey32.exe"),W("Code.exe"),W("Discord.exe"),
    W("screenconnect.clientservice.exe"),W("MeshAgent.exe"),W("rdpclip.exe"),0
};
static const Wide *const shell[] = {
    W("ShellExperienceHost.exe"),W("StartMenuExperienceHost.exe"),
    W("SearchHost.exe"),W("SearchApp.exe"),W("TextInputHost.exe"),
    W("LockApp.exe"),W("explorer.exe"),W("AsMonitorControl.exe"),
    W("NVIDIA Overlay.exe"),W("AsHotplugCtrl.exe"),W("WindowsInternal.ComposableShell.Experiences.TextInput.InputApp.exe"),0
};

static int WIN check_window(Handle window, intptr_t ignored) {
    (void)ignored;
    if (!API(9,int,Handle)(window) || !API(10,int,Handle)(window)) return 1;
    Dword cloaked=0;
    if (API(15,int,Handle,Dword,void *,Dword)(window,14,&cloaked,4)==0 && cloaked) return 1;
    Dword pid=0;
    API(11,Dword,Handle,Dword *)(window,&pid);
    for (unsigned i=0;i<count;++i) {
        if (processes[i].pid!=pid) continue;
        const Wide *name=processes[i].name;
        if (!matches(name,shell)) record(name);
        break;
    }
    return 1;
}

static int scan(void) {
    Dword pid=API(4,Dword,void)();
    if (!API(3,int,Dword,Dword *)(pid,&own_session)) return 0;
    if (API(18,int,int)(0x1000)) record(W("Remote Desktop session"));
    Handle snapshot=API(0,Handle,Dword,Dword)(2,0);
    if (snapshot==(Handle)(intptr_t)-1) return 0;
    Process row;
    row.size=sizeof(row);
    int more=API(1,int,Handle,Process *)(snapshot,&row);
    while (more && count<4096) {
        if (row.pid!=pid) {
            if (matches(row.name,blocked)) record(row.name);
            Dword session;
            if (API(3,int,Dword,Dword *)(row.pid,&session) && session==own_session) {
                processes[count].pid=row.pid;
                for (unsigned i=0;i<260;++i) processes[count].name[i]=row.name[i];
                ++count;
            }
        }
        more=API(2,int,Handle,Process *)(snapshot,&row);
    }
    Dword status=API(17,Dword,void)();
    API(5,int,Handle)(snapshot);
    return count>0 && !more && status==18 && API(8,int,void *,intptr_t)((void *)check_window,0);
}

static int locate_edge(void) {
    const Wide *const roots[]={W("ProgramFiles(x86)"),W("ProgramW6432"),W("ProgramFiles"),0};
    for (unsigned i=0;roots[i];++i) {
        Dword n=API(6,Dword,const Wide *,Wide *,Dword)(roots[i],edge,1024);
        if (!n || n>=1024) continue;
        if (!append(edge,1024,W("\\Microsoft\\Edge\\Application\\msedge.exe"))) continue;
        Dword attributes=API(7,Dword,const Wide *)(edge);
        if (attributes!=0xffffffff && !(attributes&16)) return 1;
    }
    return 0;
}
#ifndef GUI_SETUP
static void alert(const Wide *message) {
    API(12,int,Handle,const Wide *,const Wide *,unsigned)(0,message,W("Quiznexa Exam Browser"),0x10);
}
#endif
static int launch(void) {
    Dword n=API(6,Dword,const Wide *,Wide *,Dword)(W("LOCALAPPDATA"),profile,1024);
    if (!n || n>=1024 || !append(profile,1024,W("\\QuiznexaExamBrowser"))) return 0;
    if (!append(command,4096,W("\"")) || !append(command,4096,edge) ||
        !append(command,4096,W("\" --user-data-dir=\"")) || !append(command,4096,profile) ||
        !append(command,4096,W("\" --disable-extensions --no-first-run --kiosk https://quiznexa-student.vercel.app/?kiosk=1#/sign-in --edge-kiosk-type=fullscreen"))) return 0;
    uintptr_t startup[13]={0}, process[3]={0};
    startup[0]=sizeof(startup);
    if (!API(13,int,const Wide *,Wide *,void *,void *,int,Dword,void *,const Wide *,void *,void *)(
        edge,command,0,0,0,0,0,0,startup,process)) return 0;
    API(5,int,Handle)((Handle)process[0]);
    API(5,int,Handle)((Handle)process[1]);
    return 1;
}

#ifndef GUI_SETUP
void WIN entry(void) {
    unsigned exit_code=1;
    if (!scan()) alert(W("Windows system check could not complete. Restart Windows and try again."));
    else if (failed) {
        static Wide message[1024];
        append(message,1024,W("System check blocked Student sign-in. Close the listed apps or disconnect remote access, then reopen Quiznexa.\n\n"));
        append(message,1024,reasons);
        alert(message);
    } else if (!locate_edge()) alert(W("Microsoft Edge was not found in Windows Program Files."));
    else if (!launch()) alert(W("Quiznexa could not open Microsoft Edge."));
    else exit_code=0;
    API(14,void,unsigned)(exit_code);
}

#else
#include "setup_ui.h"
#endif
