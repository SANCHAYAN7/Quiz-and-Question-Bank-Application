#!/bin/sh
set -eu
cd "$(dirname "$0")"
gcc -DGUI_SETUP -c -O1 -mcmodel=large -fno-pic -fno-asynchronous-unwind-tables \
    -fno-stack-protector -ffreestanding -fno-ident launcher.c
ld -mi386pep --subsystem windows --dynamicbase --nxcompat --no-insert-timestamp \
    -e entry -o raw.exe launcher.o
python3 package_pe.py
