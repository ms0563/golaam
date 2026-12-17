<p align="center">
  <img src="golaam/web-ui/public/golaam-orb.png" alt="Golaam's orb" width="88">
</p>

<h1 align="center">Golaam</h1>

<p align="center">
  <b>Your own AI helper, on your own computer, with any AI you like.</b><br>
  Code, research, study and job applications, mail and reminders, its own browser,<br>
  Studio, Bots and Play, in one app that remembers you.
</p>

<p align="center">
  <a href="https://golaam.com"><img alt="Download at golaam.com" src="https://img.shields.io/badge/download-golaam.com-c97a3a"></a>
  <img alt="Windows, macOS and Linux" src="https://img.shields.io/badge/runs%20on-Windows%20%7C%20macOS%20%7C%20Linux-2e323b">
  <img alt="Version 0.1, early access" src="https://img.shields.io/badge/version-0.1%20early%20access-2e323b">
  <a href="LICENSE"><img alt="Licence: AGPL-3.0" src="https://img.shields.io/badge/licence-AGPL--3.0-2e323b"></a>
  <a href="https://github.com/anomalyco/opencode"><img alt="Built on OpenCode" src="https://img.shields.io/badge/built%20on-OpenCode-2e323b"></a>
</p>

<p align="center">
  <a href="https://golaam.com"><img src="golaam/readme/golaam-film.webp" width="880" alt="One box, every job: Golaam finds jobs, writes a literature review, builds a bakery's website, makes jewellery photos and finds a flight in its own browser"></a>
</p>

<p align="center">
  <a href="#install">Install</a> ·
  <a href="#what-it-does">What it does</a> ·
  <a href="#any-ai-you-like">Any AI you like</a> ·
  <a href="#your-data-stays-yours">Your data</a> ·
  <a href="https://golaam.com">golaam.com</a>
</p>

---

Golaam is one assistant for everything you'd ask of an AI. Ask it to find
master's programmes you can actually get into, explain an algorithm and then
write the C++, reply to your shop's customers in their own language, research a
topic with real sources, or pick a film for tonight. It runs in its own app on
your computer, works with whichever AI you choose (a model on your own machine,
a free key, or the ChatGPT or Claude plan you already pay for), and keeps one
memory of you across every chat and every model.

*Golaam is in early access: free, open source, and changing quickly.*

## Install

**Windows:** open PowerShell (press Start, type PowerShell) and paste:

```powershell
irm golaam.com/install.ps1 | iex
```

**macOS and Linux:** open Terminal and paste:

```sh
curl -fsSL golaam.com/install.sh | sh
```

Then open **Golaam**, pick an AI in the first screen (a free key takes two
minutes, or use a model on your own computer), and ask. The installer sets up
everything it needs; about 3.5 GB free space, and the first install downloads
about 1 GB. [More on installing, updating and removing](#more-on-installing).

## What it does

Ask Golaam "what can you do?" and it opens its own guide, or type `/golaam` to
read it yourself. The pictures below are Golaam's own screens, shown with made-up
people and data.

### Write code, and learn while it does

Golaam is a full coding agent (it is built on [OpenCode](https://github.com/anomalyco/opencode)):
it writes, runs and fixes code, builds apps and websites, and explains them as
simply as you want. The same Golaam also runs in a terminal window, with the same
chats, models and memory.

<p align="center"><img src="golaam/readme/code.webp" width="760" alt="Asked to explain Dijkstra like I'm 10, Golaam explains it with towns and roads, then writes the C++"></p>

### Research with real sources

`/research` and a topic gives you a report with real sources, quick or
thorough. It keeps running even if you close the window. Steer it while it
runs, dig into any part, keep it up to date every week, and turn it into
slides, a spoken summary, a literature review or a paper draft. Where the
evidence is thin, it says so.

<p align="center"><img src="golaam/readme/research.webp" width="640" alt="A literature review on air pollution and children's asthma in Asian cities: 13 papers, OpenAlex and PubMed, with where the evidence is uneven"></p>

### Study and job applications

Tell it what you want in your own words. It checks programmes, scholarships and
jobs on their official pages, keeps only the ones that fit you, and works out
every step to get there, with reminders before each date. Cover letters and
CVs use only your real facts.

<p align="center"><img src="golaam/readme/masters.webp" width="760" alt="Golaam checked 23 master's programmes on their official pages; 4 fit, with funding, deadline and whether you can apply"></p>

<p align="center"><img src="golaam/readme/road.webp" width="760" alt="The road to a funded M.Sc.: 11 steps worked out, from checking requirements to enrolling, each with its next action and date"></p>

Job search goes in six steps: your profile, new postings, a shortlist that says
why each job fits and where you fall short, applications, interviews and
outcomes.

<p align="center"><img src="golaam/readme/jobs.webp" width="640" alt="A job shortlist with scores, why the top job ranked highest, and the gaps to know about"></p>

### Mail, letters and reminders

Golaam reads and searches your mail, saves attachments and writes drafts. It
keeps an eye on what you ask it to follow, and tells you what needs you.
Reminders come from any chat: "remind me a week before Ammu's birthday".

<p align="center"><img src="golaam/readme/mail.webp" width="760" alt="Golaam drafts a reference-letter request to a ward supervisor and lists the two things to settle before it goes out"></p>

<p align="center"><img src="golaam/readme/reminder.webp" width="640" alt="A yearly birthday reminder, and a gift search added a few days before"></p>

### Your shop, in your customers' language

Ask in any language. Golaam reads your own price and stock sheets and drafts
the replies.

<p align="center"><img src="golaam/readme/shop.webp" width="640" alt="Three customers' messages answered in Bangla, with prices and stock read from the shop's own sheets"></p>

### Its own browser

Golaam opens pages, reads them, clicks and types, and you can watch it live.
Sign in once yourself (**Take control**) and it keeps the sign-in.

<p align="center"><img src="golaam/readme/browser.webp" width="760" alt="Golaam's browser searching flights, choosing a date and a window seat, and stopping at Review and pay"></p>

### It keeps going while you're away

Hand off a task and carry on. Activity shows what runs in the background, and
on your phone (Telegram) you can chat with Golaam, answer its questions with a
tap, and get its messages and files.

<p align="center"><img src="golaam/readme/activity.webp" width="760" alt="Activity: a statement of purpose being written in the background, a weekly scholarship scan, a finished research report"></p>

<p align="center"><img src="golaam/readme/phone.webp" width="520" alt="Settings, Your phone: connect Telegram in three steps"></p>

### Bots, Studio and Play

**Bots** are helpers with their own name, job, model and routines, such as a
tutor, a shop assistant, or a scout that checks scholarships every Monday. Put
several in a group and they work it out together. **Studio** makes product
photos post-ready, writes captions, and turns photos into a short video.
**Play** finds something to watch tonight and plays it in a built-in player.

<p align="center"><img src="golaam/readme/bots.webp" width="760" alt="Bots: Tutor, Shop and Scout, each with its own job"></p>

<p align="center"><img src="golaam/readme/play.webp" width="760" alt="Play: films picked for 'something funny for three people tonight', and classic comedies"></p>

### It remembers you

One memory for every chat and every model. See, change or forget any of it in
**Settings › Memory**. **Off the record** chats keep nothing at all.

<p align="center"><img src="golaam/readme/memory.webp" width="640" alt="Settings, Memory: what Golaam knows about you, each line editable or removable"></p>

## Any AI you like

Pick one in the first screen, or any time in **Settings › Accounts & models**.
Change the AI whenever you like: Golaam keeps the same memory, tools and chats.

- **On your own computer:** local models through [Ollama](https://ollama.com).
- **Free keys:** NVIDIA (build.nvidia.com), Groq, OpenRouter's free models, Gemini.
- **API keys:** OpenRouter, NVIDIA, Gemini, Groq, Cloudflare, SiliconFlow and
  any OpenAI-compatible service, several keys for one provider included.
- **Plans you already have:** ChatGPT Plus/Pro, GitHub Copilot, Claude on your
  own plan, and ChatGPT on the web (any plan, Free included).

When a model fails (out of credit, rate limited, down), Golaam asks which to
use instead.

<p align="center"><img src="golaam/readme/setup.webp" width="640" alt="Choose your AI: Free, I already pay for an AI, On this computer, or 328 more providers"></p>

### New: Models for this computer

Golaam looks at your computer (its graphics card, memory and system) and tells
you which local models run well on it, which run slowly, and which are too big.
Browse Ollama's whole library, install one with a click, and it joins the model
menu. Open it from the model menu's last line, or **Settings › Accounts &
models › Local models**.

<p align="center">
  <img src="golaam/readme/models.webp" width="560" alt="Models for this computer: Windows, GeForce GTX 1060 6 GB, 16 GB memory; models marked Fits, with sizes and Install">
  <img src="golaam/readme/modelmenu.webp" width="300" alt="The model menu: qwen2.5:7b fits this computer, best here; gpt-oss:20b runs slowly here">
</p>

## Your data stays yours

- Everything lives on your computer, in `~/.golaam-next`: keys, settings,
  chats, memory, bots, tasks and schedules.
- Nothing is sent anywhere except to the AI and the services you connect
  yourself.
- Golaam answers only on your own machine (127.0.0.1), and every request needs
  its access code.
- Before anything is sent, paid, submitted or deleted, it asks you first.

## More on installing

<details>
<summary><b>Before you start, and what the line does</b></summary>

- About **3.5 GB** free space; the first install downloads about 1 GB.
- Nothing else to install by hand: the installer sets up [Bun](https://bun.sh)
  (the program Golaam runs on) when it isn't there yet, from its official release
  with its checksum checked, and installs the Golaam app.
- It ends with Golaam's **setup checks**: what's ready and what's missing.

The line downloads Golaam's code from this repository into your own user folder
(`%LOCALAPPDATA%\Programs\Golaam` on Windows, `~/.local/share/golaam` on macOS
and Linux; no admin rights) and runs its installer, `golaam/install.ps1` or
`golaam/install.sh`. Read both scripts first if you like:
[golaam.com/install.ps1](https://golaam.com/install.ps1),
[golaam.com/install.sh](https://golaam.com/install.sh).

</details>

<details>
<summary><b>Windows says "Windows protected your PC"</b></summary>

Choose **More info → Run anyway** (Golaam isn't code-signed yet). On a PC with
**Smart App Control** on, Windows may block Golaam's programs until it is signed.

</details>

<details>
<summary><b>Opening Golaam, and the terminal</b></summary>

On Windows, press **Start** and type **Golaam**. On a Mac, open **Golaam** from
Applications, Launchpad or Spotlight. On Linux it is in your applications menu;
the first time, the installer asks for one admin command (it prints it in full):
the app's safety sandbox has to belong to the system.

Open Golaam, go to **Settings › Accounts & models** and connect an AI. Then just
ask. `/setup-golaam` (or Settings › About) shows the setup checks again any time.

From a terminal: `golaam` opens the Golaam terminal on Windows, and runs Golaam
with the address to open on macOS and Linux. `golaam-next` is its second name;
it is the command where another program already has `golaam`.

</details>

<details>
<summary><b>With Git</b></summary>

`git clone https://github.com/ms0563/golaam.git`, then run
`golaam\golaam\install.cmd` (Windows) or `sh golaam/golaam/install.sh`.

</details>

<details>
<summary><b>Update</b></summary>

- Installed with the one line: run the same line again. Your chats, keys and
  settings stay where they are.
- Installed with Git: type `/update-golaam` in Golaam.

</details>

<details>
<summary><b>Uninstall</b></summary>

Installed with the one line:

```powershell
$env:GOLAAM_UNINSTALL = '1'; irm golaam.com/install.ps1 | iex
```

```sh
curl -fsSL golaam.com/install.sh | GOLAAM_UNINSTALL=1 sh
```

Installed with Git: run the installer again with `-Uninstall` (Windows:
`golaam\install.cmd -Uninstall`) or `--uninstall` (`sh golaam/install.sh --uninstall`).
Either way it removes what it added; your data in `~/.golaam-next`, and Bun, stay.

> Golaam's folder is still called `~/.golaam-next`. That changes in a later version.

</details>

## Help Golaam grow

- **Star this repository** if Golaam is useful to you. It helps other people
  find it.
- **Tell a friend** who would like their own AI helper: [golaam.com](https://golaam.com).
- **Found a bug, or want something?** [Open an issue](https://github.com/ms0563/golaam/issues).
  Say what you did, what you expected, and what happened.

## Built on, and thanks to

Golaam stands on the shoulders of open-source work:

- **[OpenCode](https://github.com/anomalyco/opencode)** (MIT): the agent
  engine underneath Golaam (models, tools, sessions). Its licence is kept word
  for word in `LICENSE-OPENCODE`.
- **[Electron](https://www.electronjs.org)** (MIT): Golaam's app window.
- **[Hermes Agent](https://github.com/NousResearch/hermes-agent)** and
  **[Hermes Bot Mode](https://github.com/NousResearch/Hermes-Bot-Mode)**
  (MIT): the ideas behind Bots and groups, backup models and parts of
  memory.
- **OpenClaw** and **OpenMuse**: ideas for phone pairing, schedules and watches.
- **MoneyPrinterTurbo**: ideas for Studio's video engine (attributed in its files).
- **[ai-job-search](https://github.com/MadsLorentzen/ai-job-search)** (MIT):
  the starting point for Job search.
- **codex-chatgpt-web** (MIT): the ChatGPT Web connection.

Every borrowed part and where its licence is: `NOTICE.md`.

## Licence

Golaam is free software under the GNU Affero General Public License, version 3
([LICENSE](LICENSE)). OpenCode's own code keeps its MIT licence (`LICENSE-OPENCODE`).
