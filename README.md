# Hand Shape Viewer

WebCamで手を認識し、手の位置でThree.jsの立方体を操作するブラウザ用デモです。

## 機能

- Three.jsで中央に立方体を表示
- 立方体、立体文字「A」、複雑形状をボタンで切り替え
- Shape 2は`external-data/models/shape2.glb`の外部GLBデータから読み込み
- MediaPipe Tasks VisionのHand Landmarkerで手を検出
- 手のX座標で3DオブジェクトをY軸回転
- 手のY座標で3DオブジェクトをX軸回転
- 親指先と人差し指先が近い時にピンチと判定し、3Dオブジェクトを拡大
- 両手を叩く動きでオブジェクト数が1→2→4→8→16に増加
- 手の入力がない場合は5秒ごとにオブジェクト数が半分になり、最後は1個に戻る
- 右下にWebCam映像を小さく表示
- 手を認識できない時は通常の自動回転に戻る

## 起動手順

### かんたん起動

Macでは [Hand Shape Viewer Ver01.command](<./Hand Shape Viewer Ver01.command>) をダブルクリックしてください。

自動でローカルHTMLサーバーを起動し、Chromeでデモを開きます。開いたターミナル画面はサーバーなので、デモを使っている間は閉じないでください。終了する時はそのターミナル画面を閉じてください。

PCを再起動した後も、同じファイルをダブルクリックすれば起動できます。

### 手動で起動する

ターミナルでこのフォルダを開き、以下を実行します。

```bash
python3 -m http.server 8081
```

その後、ブラウザで以下を開きます。

```text
http://localhost:8081/browser-demo.html
```

### Vite版で起動する

```bash
npm install
npm run dev
```

起動後、表示されたローカルURLをブラウザで開いてください。カメラ権限を許可すると手認識が始まります。

## GitHubに公開する

このフォルダをGitHubへ公開する場合は、以下の流れでアップロードできます。

```bash
git init
git add .
git commit -m "Initial public release"
git branch -M main
git remote add origin https://github.com/takahara-glows/Hand-Shape-Viewer-Ver01.git
git push -u origin main
```

GitHub Pagesで公開する場合は、Viteのビルド成果物を使います。

```bash
npm install
npm run build
```

GitHub側では、リポジトリの`Settings > Pages`で`Source`を`GitHub Actions`にしてください。このリポジトリには`.github/workflows/deploy-pages.yml`を含めているため、`main`ブランチにpushすると自動でビルドされます。`vite.config.js`で`base: './'`を指定しているため、`https://takahara-glows.github.io/Hand-Shape-Viewer-Ver01/`でアセットを読み込めます。

このリポジトリでは、`node_modules/`、`dist/`、macOSの`.DS_Store`、作業用バックアップ画像や古いGLBなど、公開に不要なローカルファイルを`.gitignore`で除外しています。

## 注意

- カメラ利用のため、`localhost`またはHTTPS環境で開いてください。Viteの開発サーバーは`localhost`で起動します。
- 初回起動時はMediaPipeのwasmとHand Landmarkerモデルをブラウザが取得するため、インターネット接続が必要です。
- 古いMediaPipe APIではなく、`@mediapipe/tasks-vision`のTasks Vision APIを使用しています。
- JSパッケージとwasmのバージョン差を避けるため、`@mediapipe/tasks-vision`は固定バージョンにしています。
- ライセンスファイルは未設定です。第三者に再利用を許可する場合は、用途に合わせて`LICENSE`を追加してください。

## Shape 2の差し替え

Shape 2は以下の外部GLBデータを読み込んでいます。

```text
external-data/models/shape2.glb
```

現在は立体文字「A」のGLBデータが入っています。このGLBを差し替えると、Shape 2の形状を変更できます。

元になったJSONデータも参考用に残しています。
