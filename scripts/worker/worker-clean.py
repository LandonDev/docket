#!/usr/bin/env python3
"""Removes build output that can be made again and that nobody used for days: worker-clean.py [--dry-run] <root>

Hourly on a worker (70-cleanup.sh), as the agents user. A folder goes only when all of this holds:
- it is build output by its own mark: a Cargo target (its CACHEDIR.TAG and .rustc_info.json), Gradle's `build` beside
  a build.gradle, Maven's `target` beside a pom.xml, or `.next`, `.turbo` or `node_modules/.cache` beside a package.json;
- git, where the folder is in a checkout, ignores it and tracks nothing in it. So no commit, no change and no file a
  thread wrote and forgot to add is ever in one;
- no file in it changed for IDLE days, 7 or 1 once the disk is 85% full;
- no process of this user works in it or has a file of it open.
It never follows a link and never leaves <root>."""
import os, shutil, subprocess, sys, time

DAY = 86400
FULL = 0.85
TAG = b'Signature: 8a477f597d28d172789f06886806bc55'
SKIP = {'.git', 'node_modules'}


def git(folder, *args):
    return subprocess.run(['git', '-C', folder, *args], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)


def cargo_target(path):
    try:
        with open(os.path.join(path, 'CACHEDIR.TAG'), 'rb') as f:
            return f.read(len(TAG)) == TAG and os.path.isfile(os.path.join(path, '.rustc_info.json'))
    except OSError:
        return False


def kind(parent, name, beside):
    """What build output `parent/name` is, by the files beside it; None for anything else."""
    if name == 'build' and ('build.gradle' in beside or 'build.gradle.kts' in beside):
        return 'gradle'
    if name == 'target' and 'pom.xml' in beside:
        return 'maven'
    if name in ('.next', '.turbo') and 'package.json' in beside:
        return 'web'
    return 'cargo' if cargo_target(os.path.join(parent, name)) else None


def outputs(root):
    for at, folders, files in os.walk(root):
        folders[:] = [d for d in folders if not os.path.islink(os.path.join(at, d))]
        if 'node_modules' in folders:
            cache = os.path.join(at, 'node_modules', '.cache')
            if 'package.json' in files and os.path.isdir(cache) and not os.path.islink(os.path.join(at, 'node_modules')) and not os.path.islink(cache):
                yield 'web', cache
        keep = []
        for d in folders:
            if d in SKIP:
                continue
            what = kind(at, d, files)
            if what:
                yield what, os.path.join(at, d)
            else:
                keep.append(d)
        folders[:] = keep


def git_lets_go(path, what):
    parent = os.path.dirname(path)
    if git(parent, 'rev-parse', '--is-inside-work-tree').stdout.strip() != 'true':
        # Outside any checkout only Cargo's own mark is proof enough.
        return what == 'cargo'
    if git(parent, 'check-ignore', '-q', path).returncode != 0:
        return False
    tracked = git(parent, 'ls-files', '-z', '--', path)
    return tracked.returncode == 0 and not tracked.stdout


def newest(path, limit):
    """The size of the folder, or None when anything in it changed after `limit`."""
    size = 0
    for at, folders, files in os.walk(path):
        for name in files + ['.']:
            try:
                st = os.lstat(os.path.join(at, name))
            except OSError:
                return None
            if max(st.st_mtime, st.st_ctime if name != '.' else 0) > limit:
                return None
            if name != '.':
                size += st.st_blocks * 512
    return size


def in_use():
    """Every path this user's processes work in, run or have open."""
    paths = set()
    for pid in filter(str.isdigit, os.listdir('/proc')):
        base = f'/proc/{pid}'
        for link in ('cwd', 'exe'):
            try:
                paths.add(os.readlink(f'{base}/{link}'))
            except OSError:
                pass
        try:
            for fd in os.listdir(f'{base}/fd'):
                try:
                    paths.add(os.readlink(f'{base}/fd/{fd}'))
                except OSError:
                    pass
            with open(f'{base}/maps') as maps:
                paths.update(line.split(None, 5)[5].rstrip('\n') for line in maps if '/' in line)
        except (OSError, IndexError):
            pass
    return paths


def main(argv):
    dry = '--dry-run' in argv
    roots = [a for a in argv if a != '--dry-run']
    if len(roots) != 1 or roots[0].startswith('-') or not os.path.isdir(roots[0]):
        sys.exit(__doc__)
    root = os.path.realpath(roots[0])
    disk = shutil.disk_usage(root)
    # As df counts it: what root alone may use is not free.
    full = disk.used / (disk.used + disk.free)
    limit = time.time() - (1 if full >= FULL else 7) * DAY
    freed = 0
    for what, path in outputs(root):
        size = newest(path, limit)
        if size is None or not git_lets_go(path, what):
            continue
        if any(p == path or p.startswith(path + '/') for p in in_use()):
            continue
        if not dry:
            shutil.rmtree(path, ignore_errors=True)
        freed += size
        print(f"{'would remove' if dry else 'removed'} {path} ({what}, {size / 2**30:.1f} GiB)", flush=True)
    print(f"disk {full:.0%} full; {'would free' if dry else 'freed'} {freed / 2**30:.1f} GiB")


if __name__ == '__main__':
    main(sys.argv[1:])
