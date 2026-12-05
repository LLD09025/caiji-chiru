<p align="center">
  <img src="icon.png" alt="菜鸡耻辱" width="96">
</p>

<h1 align="center">菜鸡耻辱</h1>

<p align="center">
  <b>战国题材的网页格斗游戏。能把你朋友的全身照，做成在场上一拳打出去的武将。</b><br>
  <sub>纯前端，无框架，无依赖，无构建。打开网页就能玩，手机电脑都行。</sub>
</p>

<p align="center">
  <a href="https://lld09025.github.io/caiji-chiru/"><img alt="在线玩" src="https://img.shields.io/badge/%E5%9C%A8%E7%BA%BF%E7%8E%A9-%E7%82%B9%E8%BF%99%E9%87%8C-22c55e?style=flat-square"></a>
  <a href="LICENSE"><img alt="MIT" src="https://img.shields.io/badge/license-MIT-blue?style=flat-square"></a>
  <img alt="零依赖" src="https://img.shields.io/badge/%E4%BE%9D%E8%B5%96-0-7c5cff?style=flat-square">
  <img alt="纯前端" src="https://img.shields.io/badge/%E7%BA%AF%E5%89%8D%E7%AB%AF-%E5%8E%9F%E7%94%9F%20JS-f7df1e?style=flat-square">
</p>

<p align="center">
  <img src="art/cards/ganjiang.jpg" width="104">
  <img src="art/cards/chitu.jpg" width="104">
  <img src="art/cards/bagua.jpg" width="104">
  <img src="art/cards/juedou.jpg" width="104">
</p>

<p align="center">
  <sub>《战国杀》的卡面，36 张全是本地图片，一张都不联网加载。</sub>
</p>

## 直接玩

**👉 https://lld09025.github.io/caiji-chiru/**

不注册、不下载、不安装。手机浏览器打开就能打；断网也能玩单机，只是没法联机。

## 这是什么

一句话：**反王者荣耀 · 局域网照片乱斗**。

- **10 个战国武将**：白起、廉颇、荆轲、孙膑…… 按七雄势力分，各有自己的技能。
- **四种玩法**：1v1 实时格斗（三连击 + 重击 + 技能）、推塔（兵线 / 防御塔 / 基地，拆家获胜）、2-6 人乱斗、原创《战国杀》1v1 卡牌（体力点 / 装备区 / 判定区 / 锦囊，全部战国典故）。
- **照片立牌**：把朋友的全身照丢进去，自动抠图做成武将，按照片气质推荐元素和技能。
- **三档 AI**：一个人也能练，不联网就能打。
- **局域网联机**：房主开房，把地址或二维码发给朋友就开打。

## 怎么玩

左边是摇杆，右下四个键：

| 键 | 作用 |
| --- | --- |
| **攻击** | 连点最多三连击，破防后接重击 |
| **重击** | 慢、但伤害高，能打断对手动作 |
| **冲刺** | 拉近身位或者躲技能 |
| **召回** | 把兵线 / 召唤物拉回来 |

触屏、鼠标都能点，没有键盘快捷键。

## 照片立牌怎么用

1. 选「造一个角色」，把朋友的全身照丢进去
2. 自动抠图 —— 深色衣服也不会被吃掉；抠不准还能用笔刷自己修，带裁切界面
3. 它按照片的气质推荐元素和技能，你在点数内调属性、配招
4. 出阵。他就是你的武将了

照片全程在浏览器里处理，**不上传任何一张**。

## 联机

局域网玩法：房主点「开房」，把打印出来的局域网地址发给朋友，或者直接扫码进房。

只有一个坑：https 页面不允许连局域网服务（浏览器安全限制），所以要联机的话，用那个局域网地址打开网页，或者装安卓版。

## 技术

- 约 6500 行：`index.html` + `css/style.css` + 原生 JS（ES module）+ `shared/` 的规则引擎
- **没有框架、没有 npm install、没有构建步骤**，改完刷新页面就生效
- 渲染用 Canvas 2D；音效用 Web Audio 现场合成，仓库里没有音频文件
- 联机走 WebSocket（服务器在别处，不在这个仓库里）
- 整个游戏只有 733 KB，图全在 `art/cards/`

## 本地跑

```bash
git clone https://github.com/LLD09025/caiji-chiru.git
cd caiji-chiru
python3 -m http.server 8099
```

浏览器打开 `http://127.0.0.1:8099` 就能玩。

## 安卓版

想装到手机上、或者要连局域网打联机，用 APK：

https://lld09025.github.io/apps/caiji/

## 关于

16 岁高中生写的，一个周末一个周末堆出来的。同一个人的其他小软件都在 **[lld09025.github.io](https://lld09025.github.io/)**，全部免费、没有广告、不收集数据。

## What is this?

**Caiji Chiru** — a browser fighting game set in the Warring States period of ancient China. Four modes: 1v1 combat, tower push, 2-6 player brawl, and an original card duel. Upload a friend's photo and it gets auto-cut into a playable character. Pure vanilla JS, zero dependencies, no build step, plays on mobile and desktop. Chinese UI.

## 许可

[MIT](LICENSE) © 2026 爱偷懒的端 (LLD09025)
