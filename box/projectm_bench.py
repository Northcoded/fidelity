"""Opt-in, same-preset, silent PCM benchmark. Never changes kiosk units/settings."""
import argparse
import fcntl
import hashlib
import json
import os
from pathlib import Path
import shlex
import shutil
import signal
import subprocess
import sys
import tempfile
import time
import uuid
import threading
import struct

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from box import projectm, bench_protocol as protocol, projectm_textures, preset_catalog, audio_service
from box.projectm_recovery import Recovery


def build_native(target):
    try:
        flags = subprocess.check_output(["pkg-config", "--cflags", "--libs", "projectM-4", "sdl2"], text=True, stderr=subprocess.STDOUT)
    except (FileNotFoundError, subprocess.CalledProcessError) as error:
        raise RuntimeError("Native benchmark needs g++, pkg-config, SDL2 development headers and installed libprojectM 4 (projectM-4.pc). See README.") from error
    subprocess.run(["g++", "-std=c++17", "-O2", "-Wall", "-Wextra", str(ROOT / "pi/projectm_native.cpp"),
                    "-o", str(target), *shlex.split(flags)], check=True, timeout=120)


def display_env():
    env = os.environ.copy()
    try:
        output = subprocess.check_output(["systemctl", "--user", "show-environment"], text=True, timeout=4)
        for line in output.splitlines():
            key, _, value = line.partition("=")
            if key in ("DISPLAY", "WAYLAND_DISPLAY", "XAUTHORITY", "XDG_RUNTIME_DIR", "XDG_SESSION_TYPE"):
                env.setdefault(key, value)
    except (OSError, subprocess.SubprocessError):
        pass
    if not env.get("DISPLAY") and not env.get("WAYLAND_DISPLAY"):
        raise RuntimeError("No graphical session. Start the Pi desktop before benchmarking.")
    return env


def stop_process(process):
    if process is None:
        return
    try:
        os.killpg(process.pid, signal.SIGTERM)
        process.wait(timeout=5)
    except subprocess.TimeoutExpired:
        os.killpg(process.pid, signal.SIGKILL)
        process.wait()
    except ProcessLookupError:
        pass


def browser_bench(state, config, env, work, port):
    browser = next((x for name in ("chromium", "chromium-browser") if (x := shutil.which(name))), None)
    if not browser:
        raise RuntimeError("Chromium not installed")
    token = uuid.uuid4().hex
    protocol.write(state / protocol.REQUEST, {**config, "token":token})
    (state / protocol.RESULT).unlink(missing_ok=True)
    profile = work / ("chromium-" + token)
    url = f"http://localhost:{port}/projectm-bench.html?token={token}"
    child = None
    try:
        child = subprocess.Popen([browser, "--no-first-run", "--noerrdialogs", "--disable-session-crashed-bubble", "--password-store=basic",
                              f"--user-data-dir={profile}", f"--app={url}"], env=env, start_new_session=True)
        until = time.monotonic()+config["seconds"]+45
        while time.monotonic()<until:
            result = protocol.read(state / protocol.RESULT)
            if isinstance(result,dict) and result.get("token")==token:
                return result["result"]
            if child.poll() is not None:
                raise RuntimeError(f"Benchmark Chromium exited ({child.returncode})")
            time.sleep(.2)
        raise RuntimeError("Browser benchmark timed out")
    finally:
        stop_process(child)
        for name in (protocol.REQUEST,protocol.RESULT):
            (state/name).unlink(missing_ok=True)


def native_bench(binary, text, config, env, work, state):
    path = work / "selected.milk"
    path.write_text(text, encoding="utf-8")
    command=[str(binary),str(path),str(config["height"]),str(config["seconds"]),str(config["fps"]),
             *(["gles"] if config.get("gles") else [])]
    if config.get("next_text"):
        next_path=work/"next.milk";next_path.write_text(config["next_text"],encoding="utf-8")
        command.extend(["--next",str(next_path)])
    texture_report=None
    if config.get("textures"):
        texture_report=projectm_textures.stage(state,work/"textures",
            preset_catalog.analyze("","",text+"\n"+config.get("next_text",""))["textures"])
        command.extend(["--textures",str(work/"textures")])
    if not config.get("live"):
        output=subprocess.run(command,capture_output=True,text=True,env=env,
                              timeout=config["seconds"]+45,check=True)
        sample=json.loads(output.stdout.strip().splitlines()[-1])
    else:
        # Live experiment uses the capture owner's memory, never opens a second mic.
        status=json.loads(audio_service.query(state/audio_service.SOCKET,"status"))
        if not status.get("ready"):raise RuntimeError("Independent audio service not ready")
        command.append("--live")
        stop=threading.Event()
        with tempfile.TemporaryFile() as log,tempfile.TemporaryFile() as err:
            proc=subprocess.Popen(command,stdin=subprocess.PIPE,stdout=log,stderr=err,
                                  env=env,start_new_session=True)
            os.set_blocking(proc.stdin.fileno(),False)
            def pump():
                since=0
                while not stop.wait(.02):
                    try:
                        data=audio_service.query(state/audio_service.SOCKET,f"pcm {since}")
                        if len(data)>16:
                            since=struct.unpack_from(">Q",data)[0]
                            # Bounded, newest 512 samples. Drop on pipe backpressure.
                            try:os.write(proc.stdin.fileno(),data[-min(1024,len(data)-16):])
                            except BlockingIOError:pass
                    except (OSError,ValueError):pass
            thread=threading.Thread(target=pump,daemon=True);thread.start()
            try:
                proc.wait(timeout=config["seconds"]+45)
                if proc.returncode:
                    err.seek(0);raise RuntimeError(err.read(2000).decode(errors="replace") or "Native renderer failed")
                log.seek(0);sample=json.loads(log.read().decode().strip().splitlines()[-1])
            finally:
                stop.set();stop_process(proc);thread.join(timeout=3);proc.stdin.close()
    if texture_report is not None:sample["texture_budget"]=texture_report
    return sample


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--state",type=Path,required=True)
    p.add_argument("--index",type=int,default=0,help="zero-based ZIP-only preset index")
    p.add_argument("--engine",choices=("all","native","worker","main"),default="all")
    p.add_argument("--height",type=int,choices=(360,540,720,1080),default=540)
    p.add_argument("--seconds",type=int,choices=range(3,61),metavar="3-60",default=15)
    p.add_argument("--fps",type=int,choices=(30,60),default=30)
    p.add_argument("--port",type=int,default=8080)
    p.add_argument("--native-binary",type=Path,help="use an already-built benchmark binary")
    p.add_argument("--gles",action="store_true",help="native library was built with ENABLE_GLES=ON")
    p.add_argument("--textures",action="store_true",help="enable bounded native-only external textures")
    p.add_argument("--live",action="store_true",help="native-only live PCM from fidelity-audio")
    p.add_argument("--next-index",type=int,help="native-only opt-in one-second projectM soft cut to another safe ZIP preset")
    args=p.parse_args()
    if (args.textures or args.live or args.next_index is not None) and args.engine!="native":
        p.error("--textures, --live and --next-index require --engine native (not comparable to silent browser runs)")
    # This is an experiment, not a second always-on renderer. The operator
    # deliberately stops and later restarts the TV; normal playback is untouched.
    active=subprocess.run(["systemctl","--user","is-active","--quiet","fidelity-tv.service"],capture_output=True)
    if active.returncode==0:
        p.exit(2,"Stop the TV kiosk first (systemctl --user stop fidelity-tv); start it again after the benchmark.\n")
    env=display_env()
    pack=projectm.Pack(args.state);pack.catalog()
    entry=pack.read(args.index)
    if not entry:p.exit(2,"ZIP preset not found. Install projectm.zip or choose another --index.\n")
    name,text=entry;key=hashlib.sha256(text.encode()).hexdigest()
    recovery=Recovery(args.state).status()
    if recovery.get("safe") or key in recovery.get("suspects",{}):
        p.exit(2,"Preset quarantined or cooldown active. Choose a different preset when safe.\n")
    config={"height":args.height,"width":round(args.height*16/9),"seconds":args.seconds,"fps":args.fps,"text":text,"gles":args.gles,"textures":args.textures,"live":args.live}
    if args.next_index is not None:
        if args.seconds<6:p.error("--next-index requires at least 6 seconds")
        next_entry=pack.read(args.next_index)
        if not next_entry:p.error("Next preset not found")
        next_key=hashlib.sha256(next_entry[1].encode()).hexdigest()
        if next_key in recovery.get("suspects",{}):p.error("Next preset quarantined")
        config["next_text"]=next_entry[1]
    engines=("main","worker","native") if args.engine=="all" else (args.engine,)
    results=[]
    args.state.mkdir(parents=True,exist_ok=True)
    with (args.state/"projectm-bench.lock").open("a") as lock, tempfile.TemporaryDirectory(prefix="fidelity-bench-") as temp:
        try:fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        except BlockingIOError:p.exit(2,"Another projectM benchmark is running.\n")
        work=Path(temp)
        for engine in engines:
            print(f"Benchmarking {engine} at {config['width']}×{args.height}, {args.fps} fps cap…",file=sys.stderr,flush=True)
            try:
                if engine=="native":
                    binary=args.native_binary.resolve() if args.native_binary else work/"projectm-native"
                    if not args.native_binary:build_native(binary)
                    sample=native_bench(binary,text,config,env,work,args.state)
                else:sample=browser_bench(args.state,{**config,"engine":engine},env,work,args.port)
            except (RuntimeError,OSError,subprocess.SubprocessError,ValueError) as error:
                sample={"engine":engine,"error":str(error)}
                if isinstance(error,subprocess.CalledProcessError) and error.stderr:sample["detail"]=str(error.stderr)[-1000:]
            results.append(sample)
            # Do not keep exercising a preset after a possible driver failure.
            if "error" in sample:break
        result={"preset":name,"key":key,"index":args.index,"height":args.height,"target_fps":args.fps,
                "warmup_seconds":2,"next_index":args.next_index,"input":"live independent PipeWire PCM" if args.live else "512 silent mono samples per submitted frame","results":results}
        protocol.write(args.state/"projectm-bench-last.json",result)
        print(json.dumps(result,indent=2))
    return 1 if any("error" in r for r in results) else 0


if __name__=="__main__":
    sys.exit(main())

