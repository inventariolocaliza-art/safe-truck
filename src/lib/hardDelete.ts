// Único usuário que pode apagar de vez (orçamentos e pedidos). O banco confere de novo em delete_quote.
export const canHardDelete = (email?: string | null) => email?.toLowerCase() === 'ricardoluz@lynustech.com.br';
