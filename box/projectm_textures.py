"""Stage only bounded, validated image files for libprojectM's texture search path."""
from pathlib import Path, PurePosixPath
import struct
import zipfile

MAX_FILES=96
MAX_BYTES=24*1024*1024
MAX_RGBA=64*1024*1024
MAX_IMAGE=4*1024*1024
MAX_DIM=2048
SUFFIXES={".png",".jpg",".jpeg",".bmp"}


def dimensions(data):
    if data.startswith(b"\x89PNG\r\n\x1a\n") and len(data)>=33 and data[12:16]==b"IHDR":
        return struct.unpack(">II",data[16:24])
    if data[:2]==b"BM" and len(data)>=54 and struct.unpack_from("<I",data,14)[0]>=40:
        w,h=struct.unpack_from("<ii",data,18);return w,abs(h)
    if data[:2]==b"\xff\xd8":
        i=2
        while i+4<=len(data):
            if data[i]!=255:return None
            while i<len(data) and data[i]==255:i+=1
            if i>=len(data):return None
            marker=data[i];i+=1
            if marker in (0xd8,0xd9,0xda):return None
            if marker in (0x01,*range(0xd0,0xd8)):continue
            if i+2>len(data):return None
            size=int.from_bytes(data[i:i+2],"big")
            if size<2 or i+size>len(data):return None
            if marker in (0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf) and size>=8:
                h,w=struct.unpack_from(">HH",data,i+3);return w,h
            i+=size
    return None


def stage(state, destination, preferred=()):
    """No path extraction or symlinks; enforce both compressed and decoded budgets.
    Prioritize explicitly referenced filenames, then use the remaining budget for
    projectM's random texture samplers. Local owner overrides win name collisions.
    """
    state,destination=Path(state),Path(destination);destination.mkdir(parents=True,exist_ok=True)
    chosen=set();count=compressed=rgba=0
    def priority(name):
        return (Path(name).stem.lower() not in preferred,name.casefold())
    def add(name,data):
        nonlocal count,compressed,rgba
        path=Path(name)
        if path.suffix.lower() not in SUFFIXES or name.casefold() in chosen or len(name)>160:return
        if count>=MAX_FILES or not 0<len(data)<=MAX_IMAGE or compressed+len(data)>MAX_BYTES:return
        size=dimensions(data)
        if not size or min(size)<1 or max(size)>MAX_DIM:return
        # Reserve RGBA plus mipmapping (4/3) and round upward.
        cost=(size[0]*size[1]*16+2)//3
        if rgba+cost>MAX_RGBA:return
        target=destination/name
        with target.open("xb") as out:out.write(data)
        chosen.add(name.casefold());count+=1;compressed+=len(data);rgba+=cost
    local=state/"projectm-textures"
    if local.is_dir():
        for path in sorted(local.iterdir(),key=lambda p:priority(p.name)):
            if count>=MAX_FILES:break
            try:
                if path.is_symlink() or not path.is_file() or path.suffix.lower() not in SUFFIXES:continue
                with path.open("rb") as f:add(path.name,f.read(MAX_IMAGE+1))
            except OSError:pass
    try:
        with zipfile.ZipFile(state/"projectm.zip") as pack:
            candidates=[]
            for item in pack.infolist():
                path=PurePosixPath(item.filename)
                if ("textures" in [p.lower() for p in path.parts[:-1]] and path.suffix.lower() in SUFFIXES
                    and not path.is_absolute() and ".." not in path.parts and 0<item.file_size<=MAX_IMAGE
                    and ((item.external_attr>>16)&0o170000)!=0o120000):
                    candidates.append((path.name,item))
            for name,item in sorted(candidates,key=lambda x:priority(x[0]))[:4096]:
                if count>=MAX_FILES:break
                try:
                    with pack.open(item) as f:add(name,f.read(MAX_IMAGE+1))
                except (OSError,RuntimeError,zipfile.BadZipFile):pass
    except (OSError,zipfile.BadZipFile):pass
    return {"files":count,"compressed_bytes":compressed,"estimated_rgba_mipmap_bytes":rgba}
