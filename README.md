# MIPI Adapter PCB Design Skill (`mipi-adapter-pcb-design`)

![EasyEDA Pro](https://img.shields.io/badge/EasyEDA%20Pro-V4-blue)
![Antigravity](https://img.shields.io/badge/Built%20with-Antigravity-purple)
![DRC](https://img.shields.io/badge/Verification-0%20DRC%20%2B%20Visual%20Check-brightgreen)

面向 **嘉立创 EDA 专业版 V4（EasyEDA Pro V4）**、基于 **Antigravity** 开发与实战验证的 **MIPI / 显示屏 FPC 转接板** 设计规范 Skill。

本 Skill 将高速显示转接板从**机械线序核对 → 原理图绘制 → PCB 布局 → MIPI 高速差分线（强制成对过孔 + 45° 等长）→ GND 屏蔽地孔 → 铺铜与 0 DRC 验收**的完整工程铁律，以及 **嘉立创 EDA Pro V4 API 自动化避坑经验**沉淀为可复用规范，帮助 AI Agent 在后续画板与改板时一次性输出可直接打样的高质量设计。

---

## 实战验证硬件平台

本 Skill 已在以下真实硬件平台的 MIPI 显示转接板项目中完整跑通并验证（**`0` 飞线、`0` DRC 错误、`0` 警告**）：

| 项目 | 型号 / 规格 | 说明 |
| --- | --- | --- |
| **主控开发板** | **立创·泰山派 RK3566（LCSC TaishanPi RK3566）** | 31-Pin 0.3 mm 双排交错 MIPI-DSI FPC 接口（`U1`） |
| **适配显示屏** | **鱼鹰光电 4.3 寸 MIPI 屏（BOE `YDP430BT009-V1`）** | 原生分辨率 `480 × 800`（2-Lane MIPI DSI，RGB888），30-Pin 0.5 mm FPC 接口（`U2`） |
| **显示 / 触摸 IC** | 显示驱动 **`ST7102`** / 电容触摸 **`ST7123`** | 含 `TP_SCL / TP_SDA / TP_RST / TP_INT` 顶层圆形露铜测试点（`TP1~TP6`） |
| **背光升压方案** | **`MP3302DJ-LF-Z`** + 屏蔽功率电感（`L1`） | 紧凑短粗 SW 开关回路，独立背光回流走线 |
| **PCB 规格** | `37.34 × 26.29 mm`（2 层 FR4，1.6 mm） | 3 组 MIPI 差分对全部 **2 vs 2 严格成对过孔**，对内等长误差 **`0.0 mil`** |

---

## PCB 实拍效果预览（嘉立创 EDA 专业版 V4）

### 1. 3D 渲染效果图（3D Preview）
> 蓝色阻焊 + 沉金露铜测试点（`3V3 / SCL / SDA / RST / INT / GND`），单面顶层全贴片留足手焊间隔，`L1` 屏蔽功率电感与 `U1`/`U2` 异型 FPC 座子布局紧凑直观，3 组 MIPI 差分对 45° 等长蛇形线与成对过孔清晰可见。

![PCB 3D 渲染图](./images/pcb_3d.png)

### 2. PCB 顶层（正面 / Top Layer）
> 单面顶层全贴片，MIPI 3 组差分对 45° 倒角蛇形等长（`0.0 mil` 误差）、严格成对过孔，`LCM_RST` 经 `U2` 内部右侧绕至右下，原走廊补齐 GND 屏蔽地孔墙，右上角 `TP1~TP6` 顶层圆形露铜测试点带清晰丝印。

![PCB 顶层正面图](./images/pcb_top.png)

### 3. PCB 底层（背面 / Bottom Layer）
> 底层完整 GND 铺铜参考平面，MIPI 差分对从 `U1` 双排交错引脚对称下底层并排走线至成对回孔，`VLED_A / LED_K` 平行无交叉，`LCM_RST` 沿底边独立回连 `U1.5`。

![PCB 底层背面图](./images/pcb_bottom.png)

### 4. PCB 双层总览（Top + Bottom）
> 顶/底层综合视角，全板 `0` 飞线、`0` DRC 错误、`0` 警告。

![PCB 双层总览图](./images/pcb_all.png)

---

## 适用环境与前置依赖

- **EDA 软件**：嘉立创 EDA 专业版 **V4**（EasyEDA Pro V4 桌面端）
- **AI Agent 平台**：**Antigravity**
- **EDA 自动化桥接**：
  - 嘉立创 EDA 扩展：`run-api-gateway.eext`（用于连接本地 WebSocket Bridge）
  - 本地桥接服务：`easyeda-api-skill`（`bridge-server.mjs`，自动监听 `49620-49629` 端口）

---

## 目录结构

```text
.
├── SKILL.md                  # Antigravity 自动发现与加载的核心规范指令
├── README.md                 # 项目说明、硬件规格、阻抗工具与效果展示
├── scripts/
│   ├── calc_impedance.py     # 零依赖嘉立创叠层阻抗估算器 & EasyEDA V4 规则生成器
│   └── audit_pcb_rules.js    # 嘉立创 EDA V4 实板全量规则自检脚本（防偷懒/防遗漏）
└── images/
    ├── pcb_3d.png            # PCB 3D 渲染效果图
    ├── pcb_top.png           # PCB 顶层（正面）渲染图
    ├── pcb_bottom.png        # PCB 底层（背面）渲染图
    └── pcb_all.png           # PCB 双层总览图
```

---

## 新增：阻抗估算、候选尺寸生成与 EasyEDA V4 规则下发

本 Skill 内置零第三方依赖的 [scripts/calc_impedance.py](./scripts/calc_impedance.py)（纯 Python 3 标准库），支持在布线前按**嘉立创标准层压**或从嘉立创 EDA V4（v4.2+）读取的真实层叠 JSON 生成**阻抗估算与候选线宽/线距（`W / S / G`）**，检查模型适用范围与容差状态（`solved` / `out_of_model_range` / `best_effort` / `infeasible`），并仅在**同时满足容差、模型适用范围且为差分模式**时生成带**全量前置校验、指定层写入范围与完整 `(name, P, N)` 回读核验**的嘉立创 EDA V4 Bridge JS 脚本。

> **重要区分**：脚本输出的偏差为**当前公式模型的求解残差**，不等同于成品 PCB 的实测阻抗精度；用于生产的参数仍须结合板厂层叠与阻抗计算结果核对。目标阻抗无法满足或超出模型适用范围时脚本会拒绝生成规则脚本并给出可调参数建议。

### 支持的嘉立创标准层压预设
| 预设名 | 层压结构 | 默认模型 | 典型 `100 Ω` MIPI 差分推荐 (`W / S`) |
| --- | --- | :---: | --- |
| `jlc-2l-1.6` | 2 层 `1.6 mm` FR4（1 oz） | CPWG 共面波导 (`G=6 mil`) | `11.0 / 8.0 mil`（`100.08 Ω`，模型范围内） |
| `jlc-2l-1.0` | 2 层 `1.0 mm` FR4（1 oz） | CPWG 共面波导 (`G=8 mil`) | `8.3 / 6.0 mil`（`100.09 Ω`） |
| `jlc-2l-0.8` | 2 层 `0.8 mm` FR4（1 oz） | CPWG 共面波导 (`G=8 mil`) | `8.2 / 6.0 mil`（`99.93 Ω`） |
| `jlc-4l-7628` | 4 层 `1.6 mm` `JLC04161H-7628`（L1-L2 `0.2104 mm`） | 微带线（Microstrip） | `7.1 / 5.0 mil` 或 `8.0 / 6.0 mil` |
| `jlc-4l-3313` | 4 层 `1.6 mm` `JLC04161H-3313`（L1-L2 `0.0994 mm`） | 微带线（Microstrip） | `4.6 / 5.0 mil` 或 `5.0 / 6.0 mil` |
| `jlc-4l-2313` | 4 层 `1.6 mm` `JLC04161H-2313`（L1-L2 `0.10 mm`） | 微带线（Microstrip） | `4.6 / 5.0 mil` |
| `jlc-6l-3313` | 6 层 `1.6 mm` `JLC06161H-3313` 外层（L1-L2 `0.0994 mm`） | 微带线（Microstrip） | `4.6 / 5.0 mil` |
| `jlc-6l-3313-inner` | 6 层 `1.6 mm` `JLC06161H-3313` 内层 L3（`0.1164 / 0.55 mm`，0.5 oz） | 带状线（Stripline） | `4.5 / 7.0 mil`（`99.77 Ω`，无阻焊影响） |

### 常用命令示例
```bash
# 1. 反算 4 层 3313 叠层 100Ω MIPI 差分线宽/线距，并生成带前置检查与回读核验的 EasyEDA V4 规则脚本（仅更新层键 1）
python scripts/calc_impedance.py --stackup jlc-4l-3313 --target 100 --pairs "MIPI_CLK:MIPI_CLKP:MIPI_CLKN,MIPI_D0:MIPI_D0P:MIPI_D0N,MIPI_D1:MIPI_D1P:MIPI_D1N" --layer-keys "1" --emit-easyeda-js

# 2. 反算 2 层 1.6mm 共面波导 (G=6 mil) 100Ω MIPI 线宽/线距（自动优先选择模型范围内候选 11.0/8.0 mil）
python scripts/calc_impedance.py --stackup jlc-2l-1.6 --target 100 --g-mil 6 --pairs "MIPI_CLK:MIPI_CLKP:MIPI_CLKN,MIPI_D0:MIPI_D0P:MIPI_D0N,MIPI_D1:MIPI_D1P:MIPI_D1N" --layer-keys "1" --emit-easyeda-js

# 3. 已知线宽线距，正向核算当前阻抗 (如 2 层 1.6mm W=8/S=8/G=10 mil)
python scripts/calc_impedance.py --stackup jlc-2l-1.6 --w-mil 8 --s-mil 8 --g-mil 10

# 4. 反算 6 层 3313 内层 L3 非对称带状线（Stripline）100Ω MIPI 差分线宽/线距（或用 --mode stripline --h-mm ... --h2-mm ... 自定义）
python scripts/calc_impedance.py --stackup jlc-6l-3313-inner --target 100

# 5. 估算 90Ω USB 差分 或 50Ω 单端射频/时钟线（单端仅估算，禁止 --emit-easyeda-js）
python scripts/calc_impedance.py --stackup jlc-4l-7628 --target 90
python scripts/calc_impedance.py --stackup jlc-4l-3313 --kind single --target 50

# 6. 直接读取 eda.pcb_Layer.getCurrentPhysicalStackingConfiguration() 导出的叠层 JSON
python scripts/calc_impedance.py --stackup-json stackup.json --target 100 --pairs "MIPI_CLK:MIPI_CLKP:MIPI_CLKN,MIPI_D0:MIPI_D0P:MIPI_D0N,MIPI_D1:MIPI_D1P:MIPI_D1N" --layer-keys "1" --emit-easyeda-js
```

> 生成的 JS 脚本会通过嘉立创 EDA V4 API 自动调用 `eda.pcb_Drc.createDifferentialPair()` 注册差分对，并将算好的线宽（`strokeWidthTables`）、对内间距（`diffPairSpacingTables`）和对内等长容差（`differentailPairLenTolerMax`）直接写入当前 DRC 规则配置。

---

## 核心规范一览

### 1. 画图前机械与线序核对
- 结合屏幕规格书与主板定义，先行确认背靠背翻转（180°）、侧边出线等装配姿态，核对 FPC 排线同面/异面及上下接座子是否存在线序镜像。
- **绝对锁定用户手动约束**：一旦用户手动调整好板框（`Layer 11`）或核心 FPC 座子坐标/角度，后续自动布局、布线、铺铜**严禁偏移哪怕 `0.1 mil`**。

### 2. 原理图规范
- **电源与信号标注严格分离**：电源网络（`VCC_3V3`、`1V8`、`5V`、`GND` 等）**只能使用电源符号**，禁止网络标签；普通信号线（`MIPI_*`、`LCM_RST`、`TP_*` 等）**只能使用网络标签**，禁止电源符号；严禁混用。
- **可读性要求**：禁止元件与文字重叠；`VCC` / `GND` 符号需拉出短导线并调整合适朝向。

### 3. PCB 布局与结构规则
- **FPC 插拔可达性**：座子朝向必须匹配实际排线出线方向，留足插拔与翻盖锁紧空间；**严禁在 FPC 座子本体/焊盘投影范围内摆放任何阻容元件**。
- **单面手焊友好**：默认顶层单面贴片，留足手工焊接间距；去耦电容紧靠电源脚；调试接口优先采用顶层圆形露铜测试点 + 清晰丝印标注。
- **开关与功率线隔离（远离电感及高频开关信号）**：MIPI 高速差分线必须与电源/背光功率线（`VCC_3V3`、`VLED_A`、`LED_K`）及高频开关器件/节点（升压电感 `L1`、续流二极管 `D1`、`SW` 节点）保持足够安全距离（同层走线间距建议 `>= 20~30 mil / 0.5~0.75 mm`，严禁 `SW` 节点与 MIPI 平行或正下方穿越），并在两者之间布置 GND 铺铜与地孔隔离墙；`SW` 回路做短粗设计。如有需要可挪动非锁定的其他电源轨器件腾出空间；若板框过紧实在不好确定，主动询问用户下一步操作（扩板、调整方案或确认屏蔽电感）。
- **紧凑与板边安全距**：减少无意义空白区域，同时保证焊盘/固定脚/走线距板框满足板厂工艺（嘉立创默认 `>= 0.30 mm`）。
- **丝印防遮挡、统一朝向与座子首尾脚标注**：所有丝印（位号与标注文字）**严禁压在焊盘、过孔或元件本体上**；同面全部丝印必须保持**统一朝向**（如全部 `0°` 正向），**严禁一个丝印旋转 `90°`、另一个旋转 `270°`** 等方向混用；所有插入/FPC 座子旁均需在丝印层清晰标注 **1 号脚（`1`）和最后一位脚（如 `30`、`31`）**。
- **板面空白处标注屏幕关键参数**：全部画完后，在板面丝印空白处（不压焊盘、保持统一朝向）添加屏幕信息铭牌，内容包含：**屏幕尺寸、屏幕驱动 IC、分辨率、多少 Pin 转多少 Pin、是否需要外接信号、是否需要外接供电及具体电压（多少 V）**。

### 4. 全板走线、MIPI 高速差分线（含 RK3566 官方指标）与逐段参考地核验
- **严禁 MIPI 线中途变宽/变距 + 同层边沿耦合**：每条 MIPI 差分线全程（顶层/底层、**过孔前后**、扇出及蛇形段）必须保持**唯一且恒定的线宽、同层配对与固定平直线距**（默认 `100 Ω ±10%` 同层边沿耦合，不采用跨层宽边耦合），绝对禁止起手 `10 mil` 过个孔就变成 `6/8 mil`。
- **避障同侧绕行 & 3W/6W 分级间距（有条件加地线隔离） & 差分测试点禁拉 Stub**：遇过孔/焊盘/元件障碍必须**整对同侧绕行**（严禁左右分叉包夹障碍物）；差分对间及与普通信号间距满足 **`>= 3W`**（空间允许时中间加接地隔离线/地铜），高频时钟对 `MIPI_CLK` 建议 **`>= 4W~6W`**；高速差分测试点必须**线上对称放置**，严禁拉 T 型分支 Stub。
- **全板导线禁直角与锐角（`<= 90°`）**：**板上的所有导线**拐角统一采用 135° 钝角（45° 倒角）或圆弧，**严禁 90° 直角与 `< 90°` 锐角**（但不得为低速线外观增加不必要换层或破坏高速参考地）。
- **对称扇出、失配端就近补偿与 RK3566 量化偏斜/总长预算**：焊盘尽量对称扇出，交错连接器内长差纳入整链路预算；蛇形绕线优先放在**长度失配发生端**；内置 **RK3566 官方基准**（全链路对内偏斜 **`<= 12 mil`**、对间偏斜 **`<= 36 mil`**、总长 **`< 6 inch / 6000 mil`**；转接板局部默认保守对内 `<= 5 mil`），**达标即停止调长**。
- **过孔上限 `<= 4` 个、缝合地孔中心距 `<= 30 mil` 与跨参考面回流**：优先减少换层，单根差分线**严禁超过 `4` 个过孔**；P/N 过孔**成对靠近并排**，同为 GND 参考面时靠近信号过孔放置对称缝合地孔（**中心距目标 `<= 30 mil`**，建议配 `8/16` 或 `10/20 mil` 过孔留足 DRC 余量）；若 4 层板跨 **GND↔电源参考面** 则就近加 **回流去耦电容**（如 `0.1 µF`）。
- **逐段检查参考地与防连续过孔断流**：对每段 MIPI 走线核验完整地参考平面，**避免一排连续密集过孔阻断回流路径**，核查底层走线/开槽跨缝（如 `VLED_A / LED_K` 横穿顶层 MIPI 投影区）及 CPWG 同层地间距 `G` 与连续性；未确认项如实标为 `NOT_CHECKED`。
- **低速线让路 + GND 屏蔽地孔围栏**：`LCM_RST` 等低速线借连接器内部空区或板边绕行，腾出的高速走廊布置 GND 缝合/屏蔽地孔。

### 5. 泪滴、铺铜、0 DRC 与防偷懒全量复核规范
- **完成前全量脚本复核（严禁只做部分）**：每次完成修改后必须对实时 PCB 执行 [scripts/audit_pcb_rules.js](./scripts/audit_pcb_rules.js)，从实板几何数据逐项重新核验——覆盖**全信号铜层（L1/L2 及内层 L15..L46）与圆弧走线（`PCB_PrimitiveArc` 精确弧长与线宽）**、MIPI 全程等宽等距与同层配对、**障碍物同侧绕行（检测过孔/焊盘刺入 P/N 耦合通道）**、成对过孔（`<= 4` 个/线）与缝合地孔中心距（`<= 30 mil`）、全板 `<= 90°` 直角/锐角拐角、MIPI 避让电感/功率线与 `3W/6W` 间距、跨层参考地穿越与**连续密集过孔槽阻断回流（`>= 3` 个非 GND 过孔近距成排）**、**完整丝印审计（同时覆盖 `PrimitiveString` 文本与元件 `PrimitiveAttribute` 位号旋转一致性、压焊盘/过孔检测、连接器首尾脚标注及 6 项屏幕参数铭牌完整性）**、飞线/DRC 与机械锁定快照；任何适用项不通过必须修完重测，严禁偷懒跳过留给人工 review。
- **三模式分离（`audit` / `design` / `repair`）**：纯检查/审阅（`audit`）严禁修改规则、加泪滴、改过孔或保存文档；局部修复（`repair`）按修改前后差异独立验收（分别报告目标修复项、新增问题 `=0`、范围外旧问题），避免无故扩大改动范围；新设计与制造交付仍要求整板 `0` 飞线、`0` 错误、`0` 警告。
- **默认添加泪滴与对称复核**：全部布线完成后（`repair` 遵循本次修复范围）执行默认参数添加泪滴（工具 → 泪滴），并在高速差分区域复核线距与对称性，再进入最终灌铜与 DRC。
- **铺铜同步与 0 DRC 诚信原则**：顶/底层 GND 铺铜外框同步对齐最新板框并重建铜区；**严禁通过放宽既有规则来获取表面上的 `0 DRC`**。
- **任务完成与验收通过分离**：报告明确区分 `TASK_COMPLETED`（任务完成）与 `SIGNED_OFF` / `NOT_SIGNED_OFF`（设计验收通过/未通过），凡存在 `NOT_CHECKED` 或 `FAIL` 必需项一律标注 `NOT_SIGNED_OFF`；并附机械锁定前后数据比对与全板/局部截图（注：上述 RK3566 + ST7102 案例已通过嘉立创 EDA V4 `0` 飞线、`0` DRC 及全板目视检查）。

---

## 在 Antigravity 中安装与使用

### 方式一：项目级使用（推荐，可随项目提交 Git）
将本仓库克隆或复制到项目根目录的 `.agents/skills/mipi-adapter-pcb-design/` 下：

```bash
git clone https://github.com/ndsl95/EasyEDA-Mipi-Signal-differential-Skill.git .agents/skills/mipi-adapter-pcb-design
```

### 方式二：全局使用（本机所有 Antigravity 项目通用）
将仓库克隆到 Antigravity 全局配置目录：

- **Windows**：
  ```powershell
  git clone https://github.com/ndsl95/EasyEDA-Mipi-Signal-differential-Skill.git "$env:USERPROFILE\.gemini\config\skills\mipi-adapter-pcb-design"
  ```
- **macOS / Linux**：
  ```bash
  git clone https://github.com/ndsl95/EasyEDA-Mipi-Signal-differential-Skill.git ~/.gemini/config/skills/mipi-adapter-pcb-design
  ```

### 触发提示词示例
在嘉立创 EDA 专业版 V4 中打开工程并连接 `run-api-gateway` 扩展后，在 Antigravity 对话中直接说明需求即可自动触发本 Skill：

```text
请根据 mipi-adapter-pcb-design 规范，在嘉立创 EDA 专业版 V4 中帮我检查并优化当前 MIPI 屏幕转接板：
保持 U1/U2 与板框不动，所有 MIPI 差分对严格成对过孔并做 45° 等长，低速线避开高速走廊并补齐 GND 地孔，最终跑通 0 DRC 并截图复核。
```

---

## License

MIT
