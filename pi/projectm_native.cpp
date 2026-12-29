// Fidelity's optional native projectM 4 benchmark. No microphone or playback;
// the same silent 512-sample block used by the browser benchmark is submitted.
// Build through fidelity projectm-bench (SDL2 + projectM-4, dynamically linked).
#include <SDL.h>
#include <SDL_opengl.h>
#include <SDL_opengl_glext.h>
#include <projectM-4/projectM.h>
#include <algorithm>
#include <array>
#include <chrono>
#include <cmath>
#include <deque>
#include <fstream>
#include <iomanip>
#include <iostream>
#include <iterator>
#include <stdexcept>
#include <string>
#include <thread>
#include <vector>
#include <fcntl.h>
#include <unistd.h>
#include <cstdint>

using Clock=std::chrono::steady_clock;
static double ms(Clock::duration d){return std::chrono::duration<double,std::milli>(d).count();}
static void add(std::deque<double>& a,double x){a.push_back(x);if(a.size()>120)a.pop_front();}
static double p95(const std::deque<double>& a){
    if(a.empty())return -1;
    std::vector<double> v(a.begin(),a.end());std::sort(v.begin(),v.end());
    return v[static_cast<size_t>(std::ceil(v.size()*.95))-1];
}
static std::string num(double x){return x<0?"null":std::to_string(x);}
static std::string quoted(const std::string& s){
    std::string out="\"";
    for(unsigned char c:s){if(c=='"'||c=='\\'){out+='\\';out+=c;}else if(c>=32&&c<127)out+=c;}
    return out+'"';
}

class GpuTimer {
    PFNGLGENQUERIESPROC gen{};
    PFNGLDELETEQUERIESPROC del{};
    PFNGLBEGINQUERYPROC begin{};
    PFNGLENDQUERYPROC end{};
    PFNGLGETQUERYOBJECTIVPROC available{};
    PFNGLGETQUERYOBJECTUI64VPROC value{};
    std::deque<GLuint> pending;
    GLuint active=0;
public:
    std::deque<double> times;
    explicit GpuTimer(bool enabled){
        if(!enabled)return;
#define PROC(field,type,name) field=reinterpret_cast<type>(SDL_GL_GetProcAddress(name))
        PROC(gen,PFNGLGENQUERIESPROC,"glGenQueries");PROC(del,PFNGLDELETEQUERIESPROC,"glDeleteQueries");
        PROC(begin,PFNGLBEGINQUERYPROC,"glBeginQuery");PROC(end,PFNGLENDQUERYPROC,"glEndQuery");
        PROC(available,PFNGLGETQUERYOBJECTIVPROC,"glGetQueryObjectiv");
        PROC(value,PFNGLGETQUERYOBJECTUI64VPROC,"glGetQueryObjectui64v");
#undef PROC
    }
    bool supported() const{return gen&&del&&begin&&end&&available&&value;}
    void poll(){
        if(!supported())return;
        while(!pending.empty()){
            GLint ready=0;available(pending.front(),GL_QUERY_RESULT_AVAILABLE,&ready);
            if(!ready)break;
            GLuint q=pending.front();pending.pop_front();
            GLuint64 ns=0;value(q,GL_QUERY_RESULT,&ns);del(1,&q);add(times,ns/1e6);
        }
    }
    void start(){if(supported()&&pending.size()<4){gen(1,&active);if(active)begin(GL_TIME_ELAPSED,active);}}
    void finish(){if(active){end(GL_TIME_ELAPSED);pending.push_back(active);active=0;}}
    void reset(){if(del)for(auto q:pending)del(1,&q);pending.clear();times.clear();}
    ~GpuTimer(){reset();}
};

static void failure(const char*,const char* message,void* data){
    *static_cast<bool*>(data)=true;
    std::cerr<<"projectM rejected preset: "<<(message?message:"unknown error")<<"\n";
}

int main(int argc,char** argv){
    if(argc<5){std::cerr<<"Usage: projectm-native PRESET HEIGHT SECONDS FPS [gles] [--textures DIR] [--live] [--next PRESET]\n";return 2;}
    SDL_Window* window=nullptr;SDL_GLContext context=nullptr;projectm_handle pm=nullptr;
    auto cleanup=[&](){if(pm)projectm_destroy(pm);if(context)SDL_GL_DeleteContext(context);if(window)SDL_DestroyWindow(window);SDL_Quit();};
    try {
        bool gles=false,live=false;
        std::string textures,nextPath,nextPreset;
        for(int i=5;i<argc;++i){
            const std::string flag=argv[i];
            if(flag=="gles")gles=true;
            else if(flag=="--live")live=true;
            else if(flag=="--textures"&&i+1<argc)textures=argv[++i];
            else if(flag=="--next"&&i+1<argc)nextPath=argv[++i];
            else throw std::runtime_error("Unknown renderer option");
        }
        if(live&&fcntl(STDIN_FILENO,F_SETFL,fcntl(STDIN_FILENO,F_GETFL)|O_NONBLOCK)<0)
            throw std::runtime_error("Cannot set nonblocking audio input");
        const int height=std::stoi(argv[2]), seconds=std::stoi(argv[3]), fps=std::stoi(argv[4]);
        if(height<180||height>1080||seconds<3||seconds>60||(fps!=30&&fps!=60))throw std::runtime_error("Invalid benchmark parameters");
        const int width=static_cast<int>(std::lround(height*16.0/9));
        std::ifstream input(argv[1],std::ios::binary);
        if(!input)throw std::runtime_error("Cannot read preset");
        const std::string preset((std::istreambuf_iterator<char>(input)),{});
        if(preset.empty()||preset.size()>512000)throw std::runtime_error("Invalid preset size");
        if(!nextPath.empty()){
            if(seconds<6)throw std::runtime_error("Transition measurement needs at least six seconds");
            std::ifstream nextFile(nextPath,std::ios::binary);
            if(!nextFile)throw std::runtime_error("Cannot read next preset");
            nextPreset.assign(std::istreambuf_iterator<char>(nextFile),{});
            if(nextPreset.empty()||nextPreset.size()>512000)throw std::runtime_error("Invalid next preset");
        }
        if(SDL_Init(SDL_INIT_VIDEO)!=0)throw std::runtime_error(SDL_GetError());
        SDL_GL_SetAttribute(SDL_GL_CONTEXT_PROFILE_MASK,gles?SDL_GL_CONTEXT_PROFILE_ES:SDL_GL_CONTEXT_PROFILE_CORE);
        SDL_GL_SetAttribute(SDL_GL_CONTEXT_MAJOR_VERSION,3);SDL_GL_SetAttribute(SDL_GL_CONTEXT_MINOR_VERSION,gles?0:3);
        SDL_GL_SetAttribute(SDL_GL_DOUBLEBUFFER,1);
        window=SDL_CreateWindow("Fidelity · native projectM benchmark",SDL_WINDOWPOS_CENTERED,SDL_WINDOWPOS_CENTERED,
                                width,height,SDL_WINDOW_OPENGL|SDL_WINDOW_SHOWN);
        if(!window)throw std::runtime_error(SDL_GetError());
        context=SDL_GL_CreateContext(window);if(!context)throw std::runtime_error(SDL_GetError());
        SDL_GL_SetSwapInterval(0); // native uses its own deadline; compositor may still impose pacing
        int w=0,h=0;SDL_GL_GetDrawableSize(window,&w,&h);
        if(w!=width||h!=height)throw std::runtime_error("Drawable differs from requested dimensions");
        using GetString=const GLubyte* (APIENTRY *)(GLenum);
        auto getString=reinterpret_cast<GetString>(SDL_GL_GetProcAddress("glGetString"));
        const auto renderer=getString?getString(GL_RENDERER):nullptr;
        std::string gpu=renderer?reinterpret_cast<const char*>(renderer):"unknown";
        pm=projectm_create();if(!pm)throw std::runtime_error("projectM could not create an OpenGL instance");
        bool failed=false;
        projectm_set_preset_switch_failed_event_callback(pm,failure,&failed);
        projectm_set_window_size(pm,w,h);projectm_set_fps(pm,fps);
        projectm_set_preset_locked(pm,true);
        if(!nextPreset.empty())projectm_set_soft_cut_duration(pm,1.0);
        if(!textures.empty()){
            const char* paths[]={textures.c_str()};
            projectm_set_texture_search_paths(pm,paths,1);
        }
        auto beginLoad=Clock::now();
        projectm_load_preset_data(pm,preset.c_str(),false);
        double loadMs=ms(Clock::now()-beginLoad);
        if(failed)throw std::runtime_error("Native preset load failed");
        int count=0;double elapsed=0,firstFrameMs=-1,switchMs=-1;
        std::deque<double> intervals,cpu;
        {
            GpuTimer timer(!gles); // GLES timer queries require a separate disjoint extension path.
            std::array<float,512> pcm{};
            std::array<std::int16_t,2048> incoming{};
            auto lastPcm=Clock::now();
            int audioFrames=0;
            const auto step=std::chrono::duration_cast<Clock::duration>(std::chrono::duration<double>(1.0/fps));
            const auto warm=Clock::now()+std::chrono::seconds(2);
            auto start=warm,last=Clock::time_point{},deadline=Clock::now();
            bool measuring=false;
            while(true){
                SDL_Event e;while(SDL_PollEvent(&e))if(e.type==SDL_QUIT||(e.type==SDL_KEYDOWN&&e.key.keysym.sym==SDLK_ESCAPE))
                    throw std::runtime_error("Benchmark cancelled");
                auto now=Clock::now();
                if(now>=warm&&!measuring){measuring=true;start=now;timer.reset();}
                if(measuring&&now-start>=std::chrono::seconds(seconds)){elapsed=ms(now-start)/1000;break;}
                timer.poll();
                if(measuring&&count%8==0)timer.start();
                if(measuring&&last!=Clock::time_point{})add(intervals,ms(now-last));
                if(measuring)last=now;
                auto submit=Clock::now();
                if(measuring&&!nextPreset.empty()&&switchMs<0&&now-start>=std::chrono::seconds(seconds/2)){
                    projectm_load_preset_data(pm,nextPreset.c_str(),true);
                    switchMs=ms(Clock::now()-submit);
                }
                if(live){
                    bool received=false;
                    // The producer sends 512-sample blocks, never queue behind GL.
                    for(int burst=0;burst<4;++burst){
                        const auto bytes=read(STDIN_FILENO,incoming.data(),sizeof(incoming));
                        if(bytes<=0)break;
                        const auto samples=static_cast<size_t>(bytes)/sizeof(std::int16_t);
                        const auto n=std::min(samples,pcm.size());
                        std::move(pcm.begin()+n,pcm.end(),pcm.begin());
                        for(size_t i=0;i<n;++i)pcm[pcm.size()-n+i]=incoming[samples-n+i]/32768.0f;
                        received=true;
                    }
                    if(received){lastPcm=now;if(measuring)++audioFrames;}
                    else if(now-lastPcm>std::chrono::milliseconds(300))pcm.fill(0);
                }
                projectm_pcm_add_float(pm,pcm.data(),pcm.size(),PROJECTM_MONO);
                projectm_opengl_render_frame(pm);
                timer.finish();
                if(failed)throw std::runtime_error("Native preset render failed");
                if(measuring)add(cpu,ms(Clock::now()-submit));
                SDL_GL_SwapWindow(window);
                if(firstFrameMs<0)firstFrameMs=ms(Clock::now()-beginLoad);
                if(measuring)++count;
                deadline=std::max(deadline+step,Clock::now());
                std::this_thread::sleep_until(deadline);
            }
            timer.poll();
            int major=0,minor=0,patch=0;projectm_get_version_components(&major,&minor,&patch);
            std::cout<<std::fixed<<std::setprecision(2)<<"{\"engine\":\"native\",\"library\":\""<<major<<'.'<<minor<<'.'<<patch
                <<"\",\"gl_profile\":\""<<(gles?"GLES 3.0":"GL 3.3")<<"\",\"gpu\":"<<quoted(gpu)<<",\"width\":"<<w<<",\"height\":"<<h<<",\"target_fps\":"<<fps
                <<",\"frames\":"<<count<<",\"audio_frames\":"<<audioFrames<<",\"live\":"<<(live?"true":"false")<<",\"seconds\":"<<elapsed<<",\"fps\":"<<num(count/elapsed)
                <<",\"frame_p95\":"<<num(p95(intervals))<<",\"cpu_p95\":"<<num(p95(cpu))
                <<",\"gpu_p95\":"<<num(p95(timer.times))<<",\"gpu_samples\":"<<timer.times.size()
                <<",\"soft_switch_submit_ms\":"<<num(switchMs)<<",\"load_ms\":"<<num(loadMs)<<",\"first_frame_ms\":"<<num(firstFrameMs)<<",\"heap_mb\":null}\n";
        }
        cleanup();return 0;
    } catch(const std::exception& error){std::cerr<<error.what()<<"\n";cleanup();return 1;}
}

