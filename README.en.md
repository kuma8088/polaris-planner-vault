# Polaris Planner Vault

A preconfigured Obsidian vault. Write your goals for the year, and the quarter, month, week, and daily notes are created and linked down to today's tasks.

[日本語](README.md)

> [!IMPORTANT]
> **Everything in this vault is in Japanese**: the plugin's interface, the templates, and the instructions for AI assistants. There is no English version yet.

## What is inside

The folder `Polaris Planner Vault` in this repository is the vault you open. It contains no goals, projects, or other sample data.

- `ホーム.md`: the home view
- `いつもの1日.md`: a sample daily routine to replace with your own
- `08_テンプレート`: templates for the year, quarter, month, week, day, and project notes
- `.claude/skills`, `AGENTS.md`, `CLAUDE.md`: instructions for an AI assistant that helps you plan and review
- `.obsidian/plugins`: five plugins with settings. [Polaris Planner](https://github.com/kuma8088/obsidian-polaris-planner) is ours. TaskNotes, Periodic Notes, Calendar, and Day Planner are made by other people and included unmodified. See [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md)

## Install

You need [Obsidian](https://obsidian.md) 1.15.1 or later on a computer. An AI assistant that can read and write files on your computer is optional. The notes and the home view work without one.

1. Select **Code → Download ZIP** and unzip it somewhere outside your existing vaults. On Windows, right-click the ZIP and choose **Extract All**.
2. **Before opening it in Obsidian**, check the code as described below.
3. In Obsidian, select **Open folder as vault** and choose the `Polaris Planner Vault` folder inside the unzipped folder.
4. Obsidian asks whether you trust the author of this vault. Turn on the plugins only if you are satisfied with what you found. If you do not use an AI assistant, choose restricted mode to look around without running the plugins. Close the settings window if it opens.
5. On the home view, press the button to create the note for the year. In December there are two buttons, for this year and next year. You can create only next year's. Its daily notes are created once that week begins.

`.obsidian` and `.claude` are hidden folders. If you move the vault, move the whole folder.

Do not copy these files over a vault you already use. It can overwrite your settings.

## Check the code with an AI

Give the unzipped folder to an AI assistant and ask:

```
"Polaris Planner Vault/.obsidian/plugins" contains five plugins. Do not run or change anything.
1. Are there exactly five folders, with the versions listed in THIRD_PARTY_LICENSES.md?
2. Read all of polaris-planner/main.js. Does it use the network, read or write files
   outside the vault, or run other programs?
3. For the other four, are main.js, manifest.json, and styles.css (Calendar has none) identical to the files
   in the same version's release on the original GitHub repository?
   Download those to a separate folder and do not run them.
4. Can the other four use the network or files outside the vault? If so, what for,
   and is it active with the included data.json?
Quote what you find. Separate what you confirmed from what you could not confirm.
```

An AI can miss things. If the answer does not convince you, do not open the vault.

## Network and data

- With the included settings, the plugins do not use the network just because you open the vault. We checked this by reading the code and settings of all five
- TaskNotes can check for new versions (turned off here), connect to Google or Microsoft calendars, subscribe to calendars, call webhooks, and offer an API to other apps. These work only if you set them up
- Day Planner reads online calendars (ICS) only if you add an address
- Obsidian itself uses the network, for example to check for updates. If you use an AI assistant, the notes it reads are sent to that AI's provider
- Polaris Planner keeps two things on this device only: the names of plan notes you deleted, and the last known state of synced check marks
- Your notes stay in this folder as Markdown files. Nothing is sent to the author of this vault

## Update and stop

Do not copy a new ZIP over the vault you use. It would reset your settings, `ホーム.md`, and `いつもの1日.md`. First copy your vault folder as a backup. Then replace only `main.js`, `manifest.json`, and `styles.css` in `.obsidian/plugins/polaris-planner`, then restart Obsidian. Your notes and settings stay as they are.

If you downloaded the vault with version 0.1.0, also turn off one TaskNotes setting: **Settings → TaskNotes → 外観と操作 → チェックボックスの横に変換ボタンを表示** (the convert button next to checkboxes). Pressing that small icon replaces the line and creates a note in the wrong folder. While the setting is on, a red message appears at the top of the home view. It goes away when you turn the setting off and open the home view again.

To stop, turn off Polaris Planner under **Settings → Community plugins**. Your notes stay readable as plain Markdown. Code blocks marked `polaris-planner` remain, and you can delete them.

Report problems in [Issues](https://github.com/kuma8088/polaris-planner-vault/issues). They are public, so do not include the contents of your notes.

## Tested on

- Version 0.1.0: Obsidian 1.16.2 on macOS 27 (Apple silicon) and on Windows 11 (ARM, running in Parallels Desktop on a Mac)
- The changes in 0.1.1: only Obsidian 1.16.2 for Linux, running in Docker on a Mac
- Not tested: x64 (Intel or AMD) Windows PCs, using an AI assistant with this vault on Windows, regular Linux PCs, phones and tablets, and using two devices with sync

## License

What we made for this vault (Polaris Planner, templates, instructions, settings) is under the [MIT License](LICENSE). The other plugins keep their own licenses.

The headings on the sheets follow "reward-sense planning" (報酬感覚プランニング) introduced in the book 『ヤバい集中力』 by Yu Suzuki (鈴木祐). This vault is not affiliated with or endorsed by the author or the publisher, and the explanations were written for this vault.
