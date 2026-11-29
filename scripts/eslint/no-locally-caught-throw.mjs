function canRethrow(sourceCode, handler) {
  if (handler.param?.type !== "Identifier") {
    return false;
  }
  const [caught] = sourceCode.getDeclaredVariables(handler);
  return caught?.references.some(
    ({ identifier, from }) =>
      identifier.parent.type === "ThrowStatement" &&
      from.variableScope === caught.scope.variableScope,
  );
}

export default {
  meta: {
    type: "problem",
    schema: [],
    messages: { local: "This throw is caught locally. Return the failure directly instead." },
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
          if (
            parent.type === "TryStatement" &&
            parent.block === child &&
            parent.handler &&
            !canRethrow(context.sourceCode, parent.handler)
          ) {
            context.report({ node, messageId: "local" });
            return;
          }
        }
      },
    };
  },
};
