import type { Api, Model, SimpleStreamOptions } from "@earendil-works/pi-ai";
import { z } from "zod";
import type { WorkerEffort } from "../config/constants.ts";

const object = z.looseObject({});
const templates = z.object({
  chatTemplateArgs: object.optional(),
  chatTemplateKwargs: object.optional(),
});

function omitTemplateEffort(
  body: Record<string, unknown>,
  field: string,
  template: Record<string, unknown> = {},
) {
  const parsed = object.safeParse(body[field]);
  if (!parsed.success) {
    return;
  }
  for (const [key, value] of Object.entries(template)) {
    if (value instanceof Object && "$var" in value) {
      delete parsed.data[key];
    }
  }
  if (field === "chat_template_kwargs" && !Object.hasOwn(template, "enable_thinking")) {
    delete parsed.data.enable_thinking;
  }
  body[field] = parsed.data;
}

function omitCompletionEffort(
  body: Record<string, unknown>,
  model: Model<Api>,
  defaults: Record<string, unknown>,
) {
  const { chatTemplateArgs, chatTemplateKwargs } = templates.parse(model.compat ?? {});
  if (!("chat_template_args" in defaults)) {
    omitTemplateEffort(body, "chat_template_args", chatTemplateArgs);
  }
  if (!("chat_template_kwargs" in defaults)) {
    omitTemplateEffort(body, "chat_template_kwargs", chatTemplateKwargs);
  }
  for (const key of ["enable_thinking", "thinking", "reasoning_effort", "reasoning"]) {
    if (!(key in defaults)) {
      delete body[key];
    }
  }
  return body;
}

function omitAdapterEffort(
  payload: unknown,
  model: Model<Api>,
  sampling: SimpleStreamOptions["samplingParams"],
) {
  const parsed = object.safeParse(payload);
  if (!parsed.success) {
    return payload;
  }
  const body = parsed.data;
  const defaults = { ...model.samplingParams, ...sampling };
  switch (model.api) {
    case "openai-completions":
      return omitCompletionEffort(body, model, defaults);
    case "openai-responses":
    case "azure-openai-responses":
      if (!("reasoning" in defaults)) {
        delete body.reasoning;
      }
      break;
    case "openai-codex-responses":
      delete body.reasoning;
      break;
    case "anthropic-messages":
      delete body.thinking;
      break;
    case "google-generative-ai":
    case "google-vertex": {
      const config = object.parse(body.config);
      delete config.thinkingConfig;
      body.config = config;
      break;
    }
    case "mistral-conversations":
      delete body.reasoningEffort;
      break;
    default:
      return payload;
  }
  return body;
}

export function withRoleEffort<C, R>(
  stream: (model: Model<Api>, context: C, options?: SimpleStreamOptions) => R,
  effort: WorkerEffort | undefined,
) {
  return (model: Model<Api>, context: C, options?: SimpleStreamOptions) => {
    if (effort !== undefined) {
      return stream(model, context, {
        ...options,
        reasoning: effort === "off" ? undefined : effort,
      });
    }
    const requestModel = { ...model, samplingParamsByThinkingLevel: undefined };
    if (model.api === "anthropic-messages") {
      requestModel.compat = { ...model.compat, supportsMidConvoEffort: false };
    }
    return stream(requestModel, context, {
      ...options,
      reasoning: undefined,
      async onPayload(payload, actualModel) {
        const request = omitAdapterEffort(payload, actualModel, options?.samplingParams);
        return (await options?.onPayload?.(request, actualModel)) ?? request;
      },
    });
  };
}
