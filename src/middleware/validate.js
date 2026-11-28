/** validate({ params, query, body }) : parse avec Zod et remplace les données par la version validée */
export const validate = (schemas) => (req, _res, next) => {
  try {
    for (const part of ['params', 'query', 'body']) {
      if (schemas[part]) req[part] = schemas[part].parse(req[part] ?? {});
    }
    next();
  } catch (e) {
    next(e);
  }
};
