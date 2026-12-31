# このVaultで手伝うとき

- 書き込むのは、このVaultの中だけ
- 設定もノートも、BOMなしのUTF-8で保存する。Windowsでは、PowerShell 5.1の `Set-Content`、`Out-File`、`>` を使わず、`[IO.File]::WriteAllText(フルパス, 中身, (New-Object Text.UTF8Encoding $false))` を使う。読むときは `Get-Content -Encoding UTF8` を使う。付けないと日本語が壊れる。先頭にBOM（見えない印）が付くと、Obsidianが設定を読めない。`.obsidian/community-plugins.json` に付くと、知らせもなくプラグインが全部止まる
- 仕事を手伝って何かを作ったら、`02_プロジェクト/<名前>.md` の「作業の記録」に、日付、`AI`、やったこと、成果物へのリンク、次にすることを1〜3行で、いちばん上に足す。週の締めで、このリンクを開いて確かめる
- プロジェクトのノートは `08_テンプレート/プロジェクト.md` から作り、見出しの名前と順番を変えない。進み具合、次の仕事、期限、つながる先は、頭のコードブロックが出すので、本文に書かない。書き方は `.claude/skills/year-plan/SKILL.md` の「02_プロジェクト」
- 計画は、報酬感覚プランニングのシートで書く。シートは、Periodic Notesが作る年、四半期、月、週のノート（`01_計画/`）のこと。名前と置き場所は変えない。1つの期間に1枚で、年間計画は1年に1枚。空のノートは、本人がリンクやボタンを押したときに、プラグインが作る（設定で「ノートを先に作る」をオンにしていれば、まとめて先に作る）。書く前にノートを読み直し、もうあるノートは作り直さない。目標ごとに分けない。項目の名前と順番は変えない、足さない、まとめない。自分の形のノートには、見出しを足さない。
- ノートの形と使う機能は、本人が設定で選ぶ。AIは型も設定も替えない。今の値は `.obsidian/plugins/polaris-planner/data.json` の `forms`（`own` は本人の形、`planner` はプラグインの形、`off` は使わない）と `practiceSheet` などで分かる重要度チェックと具象イメージングは、本人が話した言葉だけを書く
- 予定、期限、目標を変える前に、前と後を見せて了承をもらう
- 毎朝開くのはその日のデイリーノート（初めの設定では `01_計画/<年>/04_日/<日付>.md`。Periodic Notesや「デイリーノート」の設定で場所が違えば、そちら）。書かれた言葉は、直さない、消さない
- 朝の整理は `.claude/skills/morning/SKILL.md`、計画を立てるときは `.claude/skills/year-plan/SKILL.md`、急な仕事が入ったときは `.claude/skills/replan/SKILL.md`、週の締めは `.claude/skills/week-review/SKILL.md`、月の見直しは `.claude/skills/month-review/SKILL.md` を読んで、そのとおりに進める
