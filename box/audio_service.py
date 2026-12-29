"""Optional renderer-independent PipeWire capture, with RAM-only PCM and local IPC.

The GUI is a consumer, not the capture owner. The server handles existing
recognition consent/provider backoff; capture never calls a third party itself.
"""
import argparse
from array import array
import io
import json
import math
import os
from pathlib import Path
import select
import socket
import socketserver
import struct
import subprocess
import threading
import time
import urllib.request
import wave

RATE=48000
RING_BYTES=RATE*2*12
CHUNK=RATE*2//10
MAX_PACKET=RATE*2//2
SOCKET="audio.sock"


class AudioRing:
    def __init__(self,clock=time.monotonic):
        self.clock=clock;self.lock=threading.Lock();self.data=bytearray()
        self.sequence=0;self.last=-100;self.generation=0
        self.level=-120.;self.problem="Starting PipeWire";self.recognition={}
    def push(self,data):
        if not data or len(data)%2: return
        with self.lock:
            self.data.extend(data)
            if len(self.data)>RING_BYTES:del self.data[:-RING_BYTES]
            self.sequence+=len(data)//2
            self.last=self.clock();self.problem=""
            samples=array("h",data)
            rms=math.sqrt(sum(x*x for x in samples)/len(samples))/32768
            self.level=max(-120.,20*math.log10(max(1e-6,rms)))
    def disconnected(self,problem):
        with self.lock:
            self.data.clear();self.generation+=1;self.sequence+=RATE
            self.last=-100;self.level=-120.;self.problem=problem
    def status(self):
        with self.lock:
            fresh=self.clock()-self.last<2
            return {"ready":fresh,"rate":RATE,"generation":self.generation,"rms_db":round(self.level,1),
                    "problem":self.problem or ("" if fresh else "Capture stalled"),
                    "recognition":self.recognition.copy()}
    def pcm(self,since):
        with self.lock:
            if self.clock()-self.last>=2:return b""
            n=min(len(self.data),MAX_PACKET,max(0,(self.sequence-since)*2) if 0<=since<=self.sequence else MAX_PACKET)
            return struct.pack(">QQ",self.sequence,self.generation)+(bytes(self.data[-n:]) if n else b"")
    def clip(self,seconds):
        with self.lock:
            n=min(len(self.data),seconds*RATE*2)
            if self.clock()-self.last>=2 or n<RATE*2*3:return b""
            data=bytes(self.data[-n:])
        # 48 kHz -> 16 kHz, normalized as in the browser path. No files.
        values=array("h",data);count=len(values)//3
        reduced=array("h",((values[i*3]+values[i*3+1]+values[i*3+2])//3 for i in range(count)))
        peak=max(1,max(abs(x) for x in reduced));gain=min(30,29490/peak)
        normalized=array("h",(max(-32767,min(32767,int(x*gain))) for x in reduced))
        buffer=io.BytesIO()
        with wave.open(buffer,"wb") as wav:
            wav.setnchannels(1);wav.setsampwidth(2);wav.setframerate(16000);wav.writeframes(normalized.tobytes())
        return buffer.getvalue()


class Handler(socketserver.StreamRequestHandler):
    def handle(self):
        self.connection.settimeout(2)
        try:
            request=self.rfile.readline(80).decode("ascii").strip().split()
            ring=self.server.ring
            if request==["status"]:payload=json.dumps(ring.status()).encode()
            elif len(request)==2 and request[0]=="pcm":payload=ring.pcm(int(request[1]))
            elif len(request)==2 and request[0]=="clip":payload=ring.clip(max(3,min(12,int(request[1]))))
            else:payload=b""
            self.wfile.write(struct.pack(">I",len(payload))+payload)
        except (OSError,ValueError):pass


class AudioServer(socketserver.ThreadingUnixStreamServer):
    daemon_threads=True
    request_queue_size=8
    slots=threading.BoundedSemaphore(4)
    def process_request(self,request,address):
        if not self.slots.acquire(blocking=False):
            self.shutdown_request(request);return
        try:super().process_request(request,address)
        except Exception:
            self.slots.release();raise
    def process_request_thread(self,request,address):
        try:super().process_request_thread(request,address)
        finally:self.slots.release()


def query(path,command):
    """Bounded one-shot IPC; the socket is readable only by this user."""
    with socket.socket(socket.AF_UNIX,socket.SOCK_STREAM) as sock:
        sock.settimeout(2);sock.connect(str(path));sock.sendall((command+"\n").encode("ascii"))
        with sock.makefile("rb") as f:
            size=f.read(4)
            if len(size)!=4:raise OSError("Audio service unavailable")
            n=struct.unpack(">I",size)[0]
            if n>RING_BYTES+64:raise OSError("Invalid audio response")
            result=f.read(n)
            if len(result)!=n:raise OSError("Truncated audio response")
            return result


def read_json(path):
    try:
        value=json.loads(path.read_text());return value if isinstance(value,dict) else {}
    except (OSError,ValueError):return {}


def background_recognition(state,ring,port):
    """When the kiosk is absent, use the same consent-gated recognition endpoint.
    Two matching independent clips are required. UI keeps its existing follower.
    """
    previous=None;last=0
    while True:
        time.sleep(2)
        page=read_json(state/"kiosk-heartbeat.json")
        allowed=read_json(state/"settings.json").get("names") is True
        reported=page.get("time",0)
        if not allowed or (isinstance(reported,(int,float)) and time.time()-reported<15):
            previous=None;last=0
            if not allowed:
                with ring.lock:ring.recognition={}
            continue
        status=ring.status()
        floor=page.get("room")
        if not isinstance(floor,(int,float)):floor=-75
        if not status["ready"] or status["rms_db"]<max(-78,min(-42,floor+6)):
            previous=None;continue
        now=time.monotonic()
        if now-last>60:previous=None
        if now-last<12:continue
        clip=ring.clip(6)
        if not clip:continue
        last=now
        try:
            req=urllib.request.Request(f"http://127.0.0.1:{port}/api/identify",data=clip,method="POST")
            with urllib.request.urlopen(req,timeout=35) as response:found=json.load(response)
            if not read_json(state/"settings.json").get("names"):continue
            song=found.get("song") if isinstance(found.get("song"),dict) else found
            if not isinstance(song,dict) or not song.get("title") or not song.get("artist"):
                previous=None;continue
            identity=song.get("provider_id") or (song["artist"].casefold(),song["title"].casefold())
            if previous==identity:
                with ring.lock:ring.recognition={"artist":song["artist"],"title":song["title"],"time":time.time()}
            previous=identity
        except (OSError,ValueError,AttributeError,TypeError):previous=None


def capture(ring,target=None):
    while True:
        process=None
        try:
            command=["pw-record","--rate",str(RATE),"--channels","1","--format","s16"]
            if target:command.extend(["--target",target])
            process=subprocess.Popen([*command,"-"],stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,bufsize=0)
            pending=b""
            while True:
                if not select.select([process.stdout],[],[],4)[0]:raise OSError("PipeWire stopped delivering audio")
                data=os.read(process.stdout.fileno(),CHUNK)
                if not data:raise OSError("PipeWire capture ended")
                pending+=data
                if len(pending)>=CHUNK:
                    n=len(pending)//CHUNK*CHUNK;ring.push(pending[:n]);pending=pending[n:]
        except OSError as error:ring.disconnected(str(error))
        finally:
            if process:
                try:process.terminate();process.wait(timeout=2)
                except subprocess.TimeoutExpired:process.kill();process.wait()
                if process.stdout:process.stdout.close()
        time.sleep(3)


def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument("--state",type=Path,required=True)
    p.add_argument("--port",type=int,default=8080);p.add_argument("--target")
    args=p.parse_args();args.state.mkdir(parents=True,exist_ok=True)
    path=args.state/SOCKET
    import fcntl
    with (args.state/"audio.lock").open("a") as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        path.unlink(missing_ok=True)
        old=os.umask(0o077)
        try:server=AudioServer(str(path),Handler)
        finally:os.umask(old)
        ring=server.ring=AudioRing()
        threading.Thread(target=capture,args=(ring,args.target),daemon=True).start()
        threading.Thread(target=background_recognition,args=(args.state,ring,args.port),daemon=True).start()
        try:server.serve_forever()
        finally:server.server_close();path.unlink(missing_ok=True)


if __name__=="__main__":main()
