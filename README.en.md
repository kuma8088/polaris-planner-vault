# Polaris Planner Vault

A preconfigured Obsidian vault. Write your goals for the year, and the quarter, month, week, and daily notes are linked down to today's tasks. A note is created when you open its link; creating them all in advance is an option that starts off.

[日本語](README.md)

> [!IMPORTANT]
> **Everything in this vault is in Japanese**: the plugin's interface, the templates, and the instructions for AI assistants. There is no English version yet.

## What is inside

The folder `Polaris Planner Vault` in this repository is the vault you open. It contains no goals, projects, or other sample data.

- `ホーム.md`: the home view. The project list and recent notes appear after you turn them on in the settings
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
5. The first time you open the home view, three questions about note formats and features appear. Press **次へ** without changing anything and then **始める** to start with the format of this vault.
6. Press the button to create the note for the year. In December there are two buttons, for this year and next year. You can create only next year's. It creates one note. Quarter, month, week, and day notes are created when you press their link or button. To create them all in advance, turn on **ノートを先に作る** under **Settings → Polaris Planner**.

The practice sheet (fields such as 障害コントラスト and 質問型アクション), the project list, and recent notes start off. Turn on what you use in the settings. The practice sheet goes into a separate note, not the daily note.

The daily note template has four headings: 頭の中を書き出す, 今日の予定, 今日の記録, and 夜のひとこと. Your goals from the year down to the week are drawn under the note title, on screen only.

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

If you are replacing 0.2.0 with 0.2.1, only the look of the home view and of the goals at the top of your daily note changes. In the home view, this week's goals are open. Press the month, the quarter, or **つながる先：** under a task to open the rest. The top of your daily note shows this week's goals. Press a period name to switch to the month, quarter, or year.

If you are replacing 0.1.2 or earlier with 0.2.0 or later, the questions do not appear on their own. The home view shows **ノートの形と使う機能を選べるようになりました。デイリーノートの上に、今の目標の枠を出すこともできます。今の使い方のまま動いています** once; press **選ぶ** to open them. Your templates are not rewritten, so your daily notes keep the same shape. The goal frame starts off. Before going back to 0.1.2, turn off **ノートを先に作る** and **目標を下の期間へ写す**.

If you downloaded the vault with version 0.1.0, also turn off one TaskNotes setting: **Settings → TaskNotes → 外観と操作 → チェックボックスの横に変換ボタンを表示** (the convert button next to checkboxes). Pressing that small icon replaces the line and creates a note in the wrong folder. While the setting is on, a red message appears at the top of the home view. It goes away when you turn the setting off and open the home view again.

To stop, turn off Polaris Planner under **Settings → Community plugins**. Your notes stay readable as plain Markdown. Code blocks marked `polaris-planner` remain, and you can delete them.

Report problems in [Issues](https://github.com/kuma8088/polaris-planner-vault/issues). They are public, so do not include the contents of your notes.

## Tested on

- Obsidian 1.16.2 on macOS 27 (Apple silicon) and on Windows 11 (ARM, running in Parallels Desktop on a Mac). The following changes in 0.2.0 were tested on macOS 27.2 (Apple silicon) with a separate sample vault: the setup questions, that updating from 0.1.2 does not change any notes by itself, the four ways to create today's note, typing and Japanese input conversion while the goal frame is shown, and turning four of the features on and off (including the goal frame). The rest, and the changes in 0.2.1, were tested on the Linux app in Docker. On macOS 27.3.1 (Apple silicon), the parts changed in 0.2.1 also looked the same in a different vault
- Not tested: 0.2.0 or later on Windows, opening this vault with 0.2.0 or later on macOS, x64 (Intel or AMD) Windows PCs, using an AI assistant with this vault on Windows, regular Linux PCs, phones and tablets, and using two devices with sync

## License

What we made for this vault (Polaris Planner, templates, instructions, settings) is under the [MIT License](LICENSE). The other plugins keep their own licenses.

The headings on the sheets follow "reward-sense planning" (報酬感覚プランニング) introduced in the book 『ヤバい集中力』 by Yu Suzuki (鈴木祐). This vault is not affiliated with or endorsed by the author or the publisher, and the explanations were written for this vault.
