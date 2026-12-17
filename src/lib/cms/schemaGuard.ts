import outputs from '@/../amplify_outputs.json';

interface IntrospectionModel {
  fields?: Record<string, unknown>;
}

interface AmplifyOutputsShape {
  data?: {
    model_introspection?: {
      models?: Record<string, IntrospectionModel>;
    };
  };
}

/**
 * Filtra los campos de SiteSettings contra los campos realmente presentes
 * en el esquema GraphQL activo de `amplify_outputs.json`, evitando errores de
 * validación `CreateSiteSettingsInput` / `UpdateSiteSettingsInput` si el backend
 * aún tiene una versión anterior desplegada.
 */
export function filterSiteSettingsPayload<T extends Record<string, unknown>>(
  payload: T
): Partial<T> {
  const typedOutputs = outputs as AmplifyOutputsShape;
  const schemaFields =
    typedOutputs.data?.model_introspection?.models?.SiteSettings?.fields;

  if (!schemaFields || Object.keys(schemaFields).length === 0) {
    return { ...payload };
  }

  const filtered: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(payload)) {
    if (key in schemaFields) {
      filtered[key] = value;
    }
  }
  return filtered as Partial<T>;
}