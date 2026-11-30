import eslint from "@eslint/js";
import { defineConfig } from "eslint/config";
import prettier from "eslint-config-prettier";
import tseslint from "typescript-eslint";

const jsFiles = ["scripts/**/*.{js,mjs}", "*.config.{js,mjs}"];
const tsFiles = ["src/**/*.ts", "test/**/*.ts"];

const noLocallyCaughtThrow = {
  meta: {
    type: "problem",
    schema: [],
    messages: { local: "This throw is caught by a surrounding catch in the same function." },
  },
  create(context) {
    return {
      ThrowStatement(node) {
        for (let child = node; child.parent; child = child.parent) {
          const parent = child.parent;
          if (
            ["ArrowFunctionExpression", "FunctionExpression", "FunctionDeclaration"].includes(
              parent.type,
            )
          ) {
            return;
          }
          if (parent.type === "TryStatement" && parent.block === child && parent.handler) {
            context.report({ node, messageId: "local" });
            return;
          }
        }
      },
    };
  },
};

const noRedundantReturnVariable = {
  meta: {
    type: "suggestion",
    schema: [],
    messages: { redundant: "Return the expression directly instead of declaring '{{name}}'." },
  },
  create(context) {
    return {
      ReturnStatement(node) {
        if (node.argument?.type !== "Identifier") {
          return;
        }
        const statements =
          node.parent.type === "SwitchCase" ? node.parent.consequent : node.parent.body;
        if (!Array.isArray(statements)) {
          return;
        }
        const previous = statements[statements.indexOf(node) - 1];
        if (
          previous?.type !== "VariableDeclaration" ||
          !["const", "let", "var"].includes(previous.kind) ||
          previous.declarations.length !== 1
        ) {
          return;
        }
        const { id, init } = previous.declarations[0];
        if (
          id.type !== "Identifier" ||
          id.name !== node.argument.name ||
          id.typeAnnotation ||
          !init
        ) {
          return;
        }
        // Inlining an anonymous function or class would change its inferred name.
        if (
          init.type === "ArrowFunctionExpression" ||
          (["ClassExpression", "FunctionExpression"].includes(init.type) && !init.id)
        ) {
          return;
        }
        const [variable] = context.sourceCode.getDeclaredVariables(previous);
        if (
          variable?.defs.length === 1 &&
          variable.references.every(
            (ref) => ref.identifier === id || ref.identifier === node.argument,
          )
        ) {
          context.report({ node: id, messageId: "redundant", data: { name: id.name } });
        }
      },
    };
  },
};

export default defineConfig(
  {
    ignores: ["node_modules/**"],
    linterOptions: { noInlineConfig: true, reportUnusedDisableDirectives: "error" },
  },
  {
    files: jsFiles,
    extends: [eslint.configs.recommended, prettier],
    languageOptions: {
      globals: { process: "readonly", console: "readonly", structuredClone: "readonly" },
    },
  },
  {
    files: tsFiles,
    extends: [eslint.configs.recommended, ...tseslint.configs.recommendedTypeChecked, prettier],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      "no-else-return": "error",
      "no-console": "error",
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-non-null-assertion": "error",
      "@typescript-eslint/ban-ts-comment": [
        "error",
        {
          "ts-ignore": true,
          "ts-nocheck": true,
          "ts-expect-error": true,
          "ts-check": false,
        },
      ],
      "@typescript-eslint/consistent-type-imports": "error",
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_" }],
      "@typescript-eslint/require-await": "off",
    },
  },
  {
    files: [...jsFiles, ...tsFiles],
    plugins: {
      ycode: {
        rules: {
          "no-locally-caught-throw": noLocallyCaughtThrow,
          "no-redundant-return-variable": noRedundantReturnVariable,
        },
      },
    },
    rules: {
      "ycode/no-locally-caught-throw": "error",
      "ycode/no-redundant-return-variable": "error",
      curly: ["error", "all"],
      eqeqeq: ["error", "always"],
      "no-empty": "error",
      "no-nested-ternary": "error",
      "no-multi-assign": "error",
      "no-sequences": "error",
    },
  },
  {
    files: ["src/**/*.ts"],
    rules: {
      complexity: ["error", 12],
      "max-depth": ["error", 3],
      "max-lines-per-function": ["error", { max: 80, skipBlankLines: true, skipComments: true }],
      "max-lines": ["error", { max: 300, skipBlankLines: true, skipComments: true }],
      "no-restricted-syntax": [
        "error",
        {
          selector: "TSAsExpression:not([typeAnnotation.typeName.name='const'])",
          message:
            "Do not cast data into a type. Parse external data with a schema or narrow a discriminated union.",
        },
        {
          selector: "UnaryExpression[operator='typeof']",
          message: "Do not hand-roll boundary shape checks. Define and parse a schema.",
        },
      ],
    },
  },
);
