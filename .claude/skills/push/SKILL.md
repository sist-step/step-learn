---
name: push
description: "STEP Learn の変更を master に直接 push する手順（AI のレビュー・origin/master への rebase・pre-push の確認・push・CI と beta へのデプロイの見届け・worktree の削除）。ユーザーが「push して」「master に入れて」「出して」「反映して」と言ったとき、または /push（Claude Code）・$push（Codex）で起動。"
---

# master に push する

このリポジトリは PR を通さず、作業ブランチのコミットを master に直接 push する。push するとそのまま beta にデプロイされる。本番には、リリースを公開するまで出ない。

push は外に出す操作なので、ユーザーが求めたときだけ行う。

## 1. 前提の確認

- `verify` スキルの確認をまだしていなければ、先に行う
- 未コミットの変更があれば、`commit` スキルでコミットする。pre-push フックは作業ツリーを確かめるので、作業ツリーがきれいでないと止まる
- 自分の担当の外の変更で、誰かに見てもらいたいときは push しない。そのときは `create-pr` スキルで PR を作る

## 2. AI のレビュー

PR のレビューがない代わりに、push する前に差分を AI にレビューさせる。

- Claude Code では `code-review` スキルを、今のブランチ（`origin/master` から分かれたあとのコミット）を対象に呼ぶ。レベルは指定しない（`max` と `ultra` は、ユーザーが求めたときだけ）
- Codex では `codex review --base origin/master` を実行する。ネットワークを使うので、サンドボックスの外での実行の承認を求める。実行できなければ、ユーザーに `/review`（ベースブランチは `origin/master`）を頼む
- どちらもない環境では、`git diff origin/master...HEAD` を読み直し、バグ・`AGENTS.md` の規則に反するところ・消し忘れがないかを自分で確かめる
- 直すべき指摘は直して新しいコミットにし、`verify` の確認のうち影響するものをやり直す
- 直さなかった指摘と、直すか判断がつかない指摘は、push の前にユーザーに伝える

## 3. origin/master に乗せる

```bash
git fetch origin master
git rebase origin/master
```

- マージコミットは作らない（`git merge` / `git pull` を使わない）
- ぶつかったら直して `git rebase --continue` する。マイグレーションがぶつかったときは `db-change` スキルに従う
- rebase で他の人の変更を取り込んだら、`npm run typecheck` をもう一度実行する。取り込んだ変更が画面に関わるなら、動作確認もやり直す

## 4. push

```bash
git push origin HEAD:master
```

- pre-push フック（`scripts/git-hooks/pre-push`）が、型チェック・lint・フォーマット・マイグレーションを確かめる。失敗したら直して新しいコミットにし、3 からやり直す
- 先に誰かが push して拒否されたら、3 からやり直す
- `--force` と `--no-verify` は使わない
- フックが動かないとき（`git config core.hooksPath` が空のとき）は、`npm install` で有効にするか、`npm run typecheck`・`npm run lint`・`npm run format:check`・`npm run db:check`・`npm run db:check:moodle` を自分で実行してから push する

## 5. 見届ける

```bash
gh run list --branch master --limit 3
gh run watch <CI の実行 ID> --exit-status
```

- CI が通ると、Deploy のワークフローが beta にデプロイする。結果をユーザーに報告する
- CI かデプロイが失敗したら、すぐに直して push する。すぐに直せないときは `git revert <コミット>` を push して master を戻し、ユーザーに伝える。master を壊したままにしない

## 6. worktree の削除

Claude Code で `EnterWorktree` で作った worktree の中で作業していたら、push したあとに削除して、メインの作業ディレクトリに戻る。

1. 消してよい状態かを確かめる。どちらかが空でなければ削除せず、ユーザーに伝える
   - `git status --porcelain`（未コミットの変更がない）
   - `git log --oneline origin/master..HEAD`（すべて master に入っている）
2. `ExitWorktree` を `action: "remove"`、`discard_changes: true` で呼ぶ。`WorktreeRemove` フックが worktree を消し、master に入ったブランチも削除する

Codex の worktree では、push したあとに `npm run worktree:finish` を実行する。master に入ったブランチを削除し、メインの作業ディレクトリを最新にする。worktree のディレクトリは Codex が片付けるので消さない
