# 单页 PDF 的本机复核
在 Mac 上使用 Poppler、Pillow、Swift 和 Vision。先在测试目录编译 swiftc <Skill>/scripts/local_ocr.swift -o local_ocr，再执行 python3 <Skill>/scripts/local_pdf_review.py 原图.pdf 新输出目录 --reader ./local_ocr --review-ccw 90。页面已正向时用 0。脚本仅接收单页 PDF。选择全新输出目录，处理失败时保留记录。
先遵循 PDF 显示旋转，再由标题/房名确认阅读方向。review_box 相对核对图，pdf_display_box 已回算到 PDF 显示页左上。图上方不能证明地理北向。
输出保留原始候选与按同文字、近同框去重的索引。对有疑点的区域可追加 --region 0.50 0.40 0.036，代表阅读页相对中心及半宽高比例。可重复指定不同半径，对照裁图和候选。坐标由待核位置确定；不在脚本中硬编码户型答案。结果不一致时保留争议，在原图核实。禁止凭相邻数字猜单位、凭颜色确定拆改、凭文字框确定完整房间轮廓。开口归属另需墙段与符号证据。

## 同项目复读

将源图放入已初始化项目的 inputs，CLI 追加 `--project 项目目录`，输出指向该项目 evidence 下新的目录。使用同一个项目复核局部时，沿用原图、阅读方向与阅读器，追加 --region。项目内的 state/pdf-review-cache 保存页分块及指定局部的 OCR 结果。源文件内容、方向、阅读器、脚本、系统或渲染版本变化会产生新的缓存键；缓存校验失败会重新读取。第一次也会保存 OCR 候选和定位。ocr_calls 与 cached_ocr_calls 按本地 OCR 调用计，和模型 token 分别统计。简单回看优先直接读取已有证据文件。项目归档可清理该项目的 pdf-review-cache，后续需要时重算。服务端只传登录账户有权读取的项目及宿主管理的阅读器路径。
