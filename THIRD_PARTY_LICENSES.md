# 入っているプラグインと、そのライセンス / Included plugins and their licenses

`Polaris Planner Vault/.obsidian/plugins` に入っているプラグインの一覧です。ほかの人が作った4つは、公開元のGitHubのリリースにあるファイルを、中身を変えずに入れています。`data.json`（設定）は、このVaultに合わせて作ったものです。それぞれのライセンスの全文は、プラグインのフォルダーの `LICENSE` にあります。

The four third-party plugins are the unmodified files from each project's GitHub release. Only `data.json` (settings) was written for this vault. The full license text is in the `LICENSE` file in each plugin folder.

| フォルダー / Folder | 名前 / Name | 版 / Version | 作った人 / Author | ライセンス / License |
|---|---|---|---|---|
| `polaris-planner` | [Polaris Planner](https://github.com/kuma8088/obsidian-polaris-planner/releases/tag/0.1.0) | 0.1.0 | EdgeShift | MIT |
| `tasknotes` | [TaskNotes](https://github.com/callumalpass/tasknotes/releases/tag/5.2.0) | 5.2.0 | Callum Alpass | MIT |
| `periodic-notes` | [Periodic Notes](https://github.com/liamcain/obsidian-periodic-notes/releases/tag/0.0.17) | 0.0.17 | Liam Cain | MIT |
| `calendar` | [Calendar](https://github.com/liamcain/obsidian-calendar-plugin/releases/tag/1.5.10) | 1.5.10 | Liam Cain | MIT |
| `obsidian-day-planner` | [Day Planner](https://github.com/ivan-lednev/obsidian-day-planner/releases/tag/0.35.1) | 0.35.1 | James Lynch, Ivan Lednev | MIT |

それぞれの `main.js` には、そのプラグインが使っているほかの部品も入っています。部品の著作権表示とライセンスの文は、[THIRD_PARTY_BUNDLED_LICENSES.txt](THIRD_PARTY_BUNDLED_LICENSES.txt) にまとめました。元の配布物にライセンスの文がない部品は、ライセンスの名前だけを書いています。

Each `main.js` also bundles the libraries that plugin uses. Their copyright notices and license texts are in [THIRD_PARTY_BUNDLED_LICENSES.txt](THIRD_PARTY_BUNDLED_LICENSES.txt). Where a package ships no license text, only the license name is given.

## SHA-256

| ファイル / File | SHA-256 |
|---|---|
| `calendar/main.js` | `7fb339e9cf9fdbe5a801fa2b8ab85b366b5b3777fbd193cbc8728bc27711d125` |
| `calendar/manifest.json` | `f3e9581338648512baa12d5b458490f7fd367918f7bdb6bd86171ce57be7d08b` |
| `obsidian-day-planner/main.js` | `64009005f0985bdc79a8b586fba14c59d4da700f019b54fed9df725e840daf2c` |
| `obsidian-day-planner/manifest.json` | `138e6280c1625d859f5cb2e1b0e46996e4af7950d7c6370c2fc7009b9d586312` |
| `obsidian-day-planner/styles.css` | `7af0dbb68f28e948bf3e550e7e7082e632fd4938f6d831fddda57aef5286b11a` |
| `periodic-notes/main.js` | `ccf1a18673693d1036fc7614c3af9d23e5edfe425d1053df81dddcc29b1f8b0e` |
| `periodic-notes/manifest.json` | `bda29323f75d3b3fcbda489335825b97fe4b574914d04635e9a7e67f2414049c` |
| `periodic-notes/styles.css` | `613f3985d4c84900ed2e25d8a46efb7b3ace6889fb71217055084084eb146238` |
| `polaris-planner/main.js` | `bde457c69749f2fb08d9336d77ac0baeff58a9d558e597fd7fc4d4d9e5ebc2da` |
| `polaris-planner/manifest.json` | `7c6316798886b1c905c5156b88e92e19e80f9f3eb00605aa7d03dea233be8043` |
| `polaris-planner/styles.css` | `c5830546900041db5308cf4788339888ba543b2bcbac8f2e6d330b4edb8d2d05` |
| `tasknotes/main.js` | `b68f5a8f2dadf45acf2bd4388828706b4a02d43c4ced1c84324cabc0e4197ad9` |
| `tasknotes/manifest.json` | `9139d68620bb8b69f62f2a4c41d7ee7b353a0aa0125c18047330e38080f0c062` |
| `tasknotes/styles.css` | `3c83f5ff8b2f7a772d74ec709e9c346d747e799a7eaa6683fb8d399500973cdf` |
