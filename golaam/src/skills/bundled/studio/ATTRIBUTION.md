# Attribution — studio

## rembg

Background removal is performed by **rembg** by Daniel Gatis:

  https://github.com/danielgatis/rembg

rembg is installed at runtime into a per-user virtualenv (see `helpers/setup.py`)
rather than vendored into this repository, so no rembg source is redistributed
here. The notice below is kept because Golaam ships the code that invokes it and
documents its models and behaviour.

Licensed under the MIT License.

---

MIT License

Copyright (c) 2020 Daniel Gatis

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

---

## Pillow

Resizing, padding and format conversion use **Pillow**, the maintained fork of
the Python Imaging Library:

  https://github.com/python-pillow/Pillow

Also installed at runtime, not vendored. Pillow is distributed under the
MIT-CMU licence.

---

## Design notes not derived from either project

The platform size table in `helpers/size.py`, the pad-not-crop default, the
cut-out detection that keeps transparency through a resize, and the workflow
prompts are Golaam's own. No claim is made over rembg's models or Pillow's
imaging code.
