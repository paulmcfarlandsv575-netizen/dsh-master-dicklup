export const HOST_MODEL_SELECTION_PATH = '侧栏「插件」→「内置插件配置」里的「子智能体」→「模型选择」';
export const HOW_TO_ALLOW_MODELS = `在 DSH ${HOST_MODEL_SELECTION_PATH}，打开「允许 Agent 为子智能体选择模型」、至少勾一个、点保存（这份清单同时限制 DSH 子智能体自己能选的模型）；或者在插件配置里写 memberModels.allowed（[{provider, model, note}]，写了就只用它）`;
export const NO_ALLOWED_MODELS = `还没有授权总管可挑的模型：总管派活时不能给成员指定模型，成员都用 DSH 的默认模型。要授权：${HOW_TO_ALLOW_MODELS}。用户自己随时能在看板上给任何会话换模型（顶部成员小卡旁的下拉，或「会话与模型」页）。`;
