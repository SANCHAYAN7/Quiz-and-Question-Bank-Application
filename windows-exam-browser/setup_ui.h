typedef struct { int left, top, right, bottom; } Rect;
typedef struct {
    Dword style; void *procedure; int class_extra, window_extra;
    Handle instance, icon, cursor, background;
    const Wide *menu_name, *class_name;
} WindowClass;

static Handle instance, main_window, action_button;
static Handle big_font, heading_font, body_font;
static Wide installed_file[1024];
static int setup_mode, phase, ticks, installed, shortcut_ok;
static const Wide *failure;
enum { READY, CHECKING, BLOCKED, PASSED, REVIEW, OPENING, ERROR_STATE };
#define RGB(r,g,b) ((r)|((g)<<8)|((b)<<16))

static void set_action(const Wide *label, int enabled) {
    API(37,int,Handle,const Wide *)(action_button,label);
    API(38,int,Handle,int)(action_button,enabled);
}

static void redraw(void) { API(36,int,Handle,void *,int)(main_window,0,0); }

static int full_install_path(void) {
    Dword n=API(6,Dword,const Wide *,Wide *,Dword)(W("LOCALAPPDATA"),installed_file,1024);
    return n && n<1024 && append(installed_file,1024,W("\\QuiznexaExamBrowser"));
}
typedef struct { Dword a; uint16_t b,c; unsigned char d[8]; } Guid;
static const Guid cls_link={0x00021401,0,0,{0xc0,0,0,0,0,0,0,0x46}};
static const Guid iid_link={0x000214f9,0,0,{0xc0,0,0,0,0,0,0,0x46}};
static const Guid iid_persist={0x0000010b,0,0,{0xc0,0,0,0,0,0,0,0x46}};
static const Guid folder_programs={0xa77f5d77,0x2e2b,0x44c3,{0xa6,0xa2,0xab,0xa6,0x01,0x05,0x4a,0x51}};
#define METHOD(obj,index,type,...) ((type (WIN *)(__VA_ARGS__))((void **)*(void **)(obj))[index])

static int create_shortcut(void) {
    if(API(42,int,void *,Dword)(0,2)<0) return 0;
    Wide *programs=0;
    Wide link_path[1024]={0};
    void *link=0, *persist=0;
    int ok=0;
    if(API(45,int,const Guid *,Dword,Handle,Wide **)(&folder_programs,0,0,&programs)>=0 &&
       append(link_path,1024,programs) &&
       append(link_path,1024,W("\\Quiznexa Exam Browser.lnk")) &&
       API(43,int,const Guid *,void *,Dword,const Guid *,void **)(&cls_link,0,1,&iid_link,&link)>=0 &&
       METHOD(link,20,int,void *,const Wide *)(link,installed_file)>=0 &&
       METHOD(link,11,int,void *,const Wide *)(link,W("--installed"))>=0 &&
       METHOD(link,0,int,void *,const Guid *,void **)(link,&iid_persist,&persist)>=0) {
        ok=METHOD(persist,6,int,void *,const Wide *,int)(persist,link_path,1)>=0;
    }
    if(persist) METHOD(persist,2,unsigned,void *)(persist);
    if(link) METHOD(link,2,unsigned,void *)(link);
    if(programs) API(44,void,void *)(programs);
    API(46,void,void)();
    return ok;
}

static int install_app(void) {
    Wide source[1024];
    Dword n=API(39,Dword,Handle,Wide *,Dword)(0,source,1024);
    if(!n || n>=1024 || !full_install_path()) return 0;
    if(!API(40,int,const Wide *,void *)(installed_file,0) && API(17,Dword,void)()!=183) return 0;
    if(!append(installed_file,1024,W("\\Quiznexa Exam Browser.exe"))) return 0;
    if(!API(41,int,const Wide *,const Wide *,int)(source,installed_file,0)) return 0;
    shortcut_ok=create_shortcut();
    return 1;
}

static int start_installed(void) {
    static Wide args[1200];
    args[0]=0;
    if(!append(args,1200,W("\"")) || !append(args,1200,installed_file) ||
       !append(args,1200,W("\" --installed"))) return 0;
    uintptr_t startup[13]={0}, process[3]={0};
    startup[0]=sizeof(startup);
    if(!API(13,int,const Wide *,Wide *,void *,void *,int,Dword,void *,const Wide *,void *,void *)(
       installed_file,args,0,0,0,0,0,0,startup,process)) return 0;
    API(5,int,Handle)((Handle)process[0]);
    API(5,int,Handle)((Handle)process[1]);
    return 1;
}

static Handle font(int size,int weight) {
    return API(49,Handle,int,int,int,int,int,Dword,Dword,Dword,Dword,Dword,Dword,Dword,Dword,const Wide *)(
      -size,0,0,0,weight,0,0,0,1,0,0,5,0,W("Segoe UI"));
}
static void fill(Handle dc,int x,int y,int w,int h,Dword color) {
    Rect rect={x,y,x+w,y+h};
    Handle brush=API(30,Handle,Dword)(color);
    API(29,int,Handle,const Rect *,Handle)(dc,&rect,brush);
    API(31,int,Handle)(brush);
}
static void draw(Handle dc,const Wide *s,Handle f,Dword color,int x,int y,int w,int h,Dword flags) {
    Rect rect={x,y,x+w,y+h};
    Handle old=API(32,Handle,Handle,Handle)(dc,f);
    API(33,Dword,Handle,Dword)(dc,color);
    API(34,int,Handle,int)(dc,1);
    API(35,int,Handle,const Wide *,int,Rect *,Dword)(dc,s,-1,&rect,flags | 0x800);
    API(32,Handle,Handle,Handle)(dc,old);
}

static void paint(Handle dc) {
    fill(dc,0,0,720,580,RGB(245,248,255));
    fill(dc,0,0,720,114,RGB(16,30,62));
    fill(dc,32,30,54,54,RGB(52,83,225));
    draw(dc,W("Q"),big_font,RGB(255,255,255),32,30,54,54,0x25);
    draw(dc,W("Quiznexa"),heading_font,RGB(255,255,255),101,36,500,33,0x20);
    draw(dc,W("EXAM BROWSER"),body_font,RGB(175,195,250),102,69,500,24,0x20);
    fill(dc,27,139,646,341,RGB(255,255,255));
    const Wide *title=W("Install Quiznexa Exam Browser");
    const Wide *description=W("Install for your Windows account and open Quiznexa from the Start menu.");
    if(setup_mode && installed) {
        title=W("Installation complete");
        description=shortcut_ok ? W("Quiznexa Exam Browser is now available in the Start menu.") :
          W("The app was installed. Windows could not create the Start menu shortcut. Use Open Quiznexa below.");
    } else if(!setup_mode) {
        title=W("Exam readiness check");
        description=W("Quiznexa checks open windows, background tools and remote access before opening Student sign-in.");
        if(phase==BLOCKED) {
            title=W("Close these apps to continue");
            description=W("Close the items below, then select Check again. Quiznexa leaves your apps running.");
        }
        if(phase==PASSED) {
            title=W("System check passed");
            description=W("Opening Quiznexa Student sign-in in Microsoft Edge.");
        }
    }
    if(failure) { title=W("Quiznexa could not continue"); description=failure; }
    draw(dc,title,big_font,RGB(19,35,70),49,163,600,47,0x20);
    draw(dc,description,body_font,RGB(50,65,98),51,221,588,73,0x10);
    if(phase==CHECKING) {
        int width=(ticks*19)%480+48;
        fill(dc,52,315,580,8,RGB(226,233,251));
        fill(dc,52,315,width,8,RGB(52,83,225));
        draw(dc,ticks<5 ? W("Checking active windows...") : W("Checking background and remote access..."),
             body_font,RGB(38,66,170),52,338,580,35,0x20);
    }
    if(phase==BLOCKED) {
        static Wide list[768];
        unsigned line=0, pos=0;
        for(unsigned i=0;reasons[i] && line<12;++i) {
            Wide c=reasons[i];
            if(c=='\n') {
                ++line;
                c=(line%2) ? ' ' : '\n';
                if(c==' ') { list[pos++]=','; list[pos++]=' '; }
                else list[pos++]=c;
            } else list[pos++]=c;
        }
        if(pos>1 && list[pos-2]==',') pos-=2;
        list[pos]=0;
        if(line==12) append(list,768,W("\nMore items detected. Run the check again after closing these."));
        draw(dc,list,body_font,RGB(164,49,49),52,299,587,153,0x10);
    }
    draw(dc,W("Quiznexa  |  Windows x64"),body_font,RGB(74,91,125),29,505,360,32,0x20);
}

static void start_check(void) {
    failure=0; failed=0; count=0; used=0; reasons[0]=0; ticks=0;
    phase=CHECKING;
    set_action(W("Checking..."),0);
    API(27,uintptr_t,Handle,uintptr_t,unsigned,void *)(main_window,1,115,0);
    redraw();
}
static intptr_t WIN handle_window(Handle window,Dword event,uintptr_t wparam,intptr_t lparam) {
    if(event==2) { API(25,void,int)(0); return 0; }
    if(event==20) return 1;
    if(event==15) {
        uintptr_t state[10]={0};
        Handle dc=API(28,Handle,Handle,void *)(window,state);
        paint(dc);
        API(50,int,Handle,void *)(window,state);
        return 0;
    }
    if(event==0x111 && (wparam&0xffff)==101) {
        if(!setup_mode) start_check();
        else if(installed) {
            if(start_installed()) { API(26,int,Handle)(window); return 0; }
            failure=W("The installation is present, but Windows could not open the app.");
        } else {
            installed=install_app();
            if(installed) { failure=0; set_action(W("Open Quiznexa"),1); }
            else failure=W("Windows could not copy the app to your local profile. Close any previous Quiznexa window and try again.");
        }
        redraw();
        return 0;
    }
    if(event==0x113 && wparam==1) {
        ++ticks;
        if(ticks==12) {
            if(!scan()) {
                phase=ERROR_STATE;
                failure=W("Windows did not complete the system check. Use Check again to retry.");
            } else phase=failed ? BLOCKED : PASSED;
            if(phase!=PASSED) {
                API(51,int,Handle,uintptr_t)(window,1);
                set_action(W("Check again"),1);
            }
        }
        if(ticks==17 && phase==PASSED) {
            API(51,int,Handle,uintptr_t)(window,1);
            if(locate_edge() && launch()) { API(26,int,Handle)(window); return 0; }
            phase=ERROR_STATE;
            failure=W("Microsoft Edge could not open. Check that Edge is installed and try again.");
            set_action(W("Check again"),1);
        }
        redraw();
        return 0;
    }
    return API(22,intptr_t,Handle,Dword,uintptr_t,intptr_t)(window,event,wparam,lparam);
}

static int installed_argument(void) {
    const Wide *s=API(47,const Wide *,void)();
    unsigned n=length(s), m=length(W(" --installed"));
    return n>=m && equal(s+n-m,W(" --installed"));
}

void WIN entry(void) {
    setup_mode=!installed_argument();
    instance=API(19,Handle,const Wide *)(0);
    big_font=font(30,700); heading_font=font(25,700); body_font=font(17,400);
    WindowClass wc={0};
    wc.procedure=(void *)handle_window;
    wc.instance=instance;
    wc.cursor=API(52,Handle,Handle,const Wide *)(0,(const Wide *)32512);
    wc.icon=API(53,Handle,Handle,const Wide *)(instance,(const Wide *)1);
    wc.class_name=W("QuiznexaExamBrowserWindow");
    API(20,uint16_t,const WindowClass *)(&wc);
    int x=(API(18,int,int)(0)-720)/2, y=(API(18,int,int)(1)-602)/2;
    main_window=API(21,Handle,Dword,const Wide *,const Wide *,Dword,int,int,int,int,Handle,Handle,Handle,void *)(
        0,wc.class_name,setup_mode ? W("Quiznexa Exam Browser Setup") : W("Quiznexa Exam Browser"),
        0x00ca0000,x>0?x:0,y>0?y:0,720,602,0,0,instance,0);
    if(!main_window) {
        API(12,int,Handle,const Wide *,const Wide *,unsigned)(0,W("Windows could not create the Quiznexa window."),W("Quiznexa"),16);
        API(14,void,unsigned)(1);
        return;
    }
    action_button=API(21,Handle,Dword,const Wide *,const Wide *,Dword,int,int,int,int,Handle,Handle,Handle,void *)(
        0,W("BUTTON"),W("Install"),0x50010001,496,502,176,45,main_window,(Handle)101,instance,0);
    API(54,intptr_t,Handle,Dword,uintptr_t,intptr_t)(action_button,0x30,(uintptr_t)body_font,1);
    API(23,int,Handle,int)(main_window,5);
    if(!setup_mode) start_check();
    uintptr_t msg[8];
    while(API(24,int,void *,Handle,unsigned,unsigned)(msg,0,0,0)>0) {
        API(55,int,const void *)(msg);
        API(56,intptr_t,const void *)(msg);
    }
    if(big_font) API(31,int,Handle)(big_font);
    if(heading_font) API(31,int,Handle)(heading_font);
    if(body_font) API(31,int,Handle)(body_font);
    API(14,void,unsigned)(0);
}
