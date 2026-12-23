# v1.5.13 跨平台执行约定

这是独立分发分支。保留原始资料签认、鸟瞰批准、逐机位审核、拒收与归档流程。原项目版本不同，先备份后按原始证据重新核实，禁止直接改版本号使旧回执通过。

## 运行位置

安装器使用用户目录下的 .cad-visual/1.5.13。Windows 使用 Scripts/python.exe，Mac 使用 bin/python。用该解释器加 -X utf8 -B 运行本技能 scripts 内脚本。不要使用系统中碰巧同名的 Python。不要在安装目录下创建客户项目。路径有空格时加引号，命令行项目根目录允许盘符，JSON 内所有项目文件只写相对路径，统一用正斜杠。文本写 UTF-8。先运行 doctor.py 确认分支及依赖。没有真实验收证据不可登记自动通过。

PDF 的原页及参考图使用 PDFium 渲染。图像和 PDF 可由支持视觉的宿主读图。单页扫描件需要本地文字辅助时可选装 RapidOCR，用 local_pdf_review.py 输入.pdf 新目录 --review-ccw 0。调用方式、局部复核及 --project 的其他限制见 local-pdf.md，省略 --reader 使用跨平台引擎，Mac 仍可指定 Swift 阅读器。建议先用简单数字和中文做样例，OCR 结果逐项回看，不能凭模型置信度确认标注。无可用识图能力就暂停。DWG 需先由客户导出 PDF 或清晰图片。

## 图像中转通道

对话模型和图像服务可以分开。仅有聊天接口、仅支持单张参考图、异步轮询或仅返回图片网址的服务不能直接使用此通道。宿主仍须能看图、调用本地脚本、保存准确记录。适配器使用 HTTPS，按照 OpenAI Images Edits 形式发 multipart 请求。即使首次鸟瞰也携带 CAD 图。字段为 model、prompt、size、n=1 和顺序重复的 image[]。仅接受 data 数组中一项 b64_json 静态 PNG，不跟随重定向。不提供明文 HTTP、自签名证书绕过或纯文本降级。域名、TLS、付款、留存政策和客户授权由交付方核实。脚本不把密钥写入项目，禁止把密钥贴进对话、模板或压缩包。

1. 用户在自己的环境提供 CAD_IMAGE_BASE_URL（含 /v1，不加 /images/edits）、CAD_IMAGE_MODEL。可选 CAD_IMAGE_SIZE 例如 1536x864。精确像素要求优先采用已批准的 output_formats。客户端进程看不到环境变量时请由用户在受信终端发起请求。CAD_IMAGE_API_KEY 只从进程环境或交互式隐藏输入读取。
2. 默认当前宿主；选用中转时在 `state/channel.json` 写 `{"schema_version":1,"execution":"relay","channel":"relay"}`。不另行测试色块。
3. 执行者保存本项目一次真实外发授权（可用已有对话原文）到 evidence/，明确允许发送本次原图、局部、相应参考图及指令到哪个服务与模型。在 state/project.json 的 authorization 记 external_upload_approved=true、service、model、snapshot（当前输入快照）、approval_evidence 和 approval_sha256。不得代填客户同意。新项目不填币种、单价或预算；旧项目已配置的限额仍有效，如需改为无金额表的方式须先确认解除旧限额。密钥不入项目。

4. project_tool.py production 项目 begin --request state/begin.json 仍是唯一入口。鸟瞰默认用第 1 页，多页时在签认前将视图 cad_page 设为指定原页序号。同版补充 PDF 须为单页。打开所有 reference_images 核实范围，核对原始 prompt，只有 dispatch=true 才能用 relay.py render 项目 工单号。局修时基图排第一，重生时排除该失败图。禁止截断参考图或指令，服务限制不满足时停止。render 使用锁定内容，成功时返回回执 JSON。把回执的实际输入、生成编号、图像路径和摘要用于原 review，并独立填写观察结果。人工或视觉宿主需要真实读取候选图，结构通过后再 style-review。收件人不得通过手写回执跳过审核。
5. 超时、非 PNG、接口拒绝等情况下先查服务商账单和项目记录，不自动重试。已记入 relay_attempt 的请求不能声明 never_dispatched。若拿不到有效候选则按原流程 reconcile 为 quarantined 并保留证据。服务端无法精确局修时按原保护区规则退回，不得调低阈值。客户变更、服务变更或权限撤回后重新核实。

## 共同验收

以相同原图、鸟瞰、模型版本、像素、材料表、机位与家具清单进行对比。先看承重墙与短墙、开口、电视内嵌、家具所属墙、数量、相对位置、朝向和遮挡，再看颜色及材质。原程序校验已登记的信息，不能识别全部虚假观察，也不能保证两个不同服务输出相同像素。保留不同版本的审核记录。
