namespace PokeIdleMulti;

/// <summary>Pequenos ajudantes de ciclo de vida das janelas e conexões do deck (sem tela, para testar).</summary>
internal static class JanelasAbertas
{
    /// <summary>Guarda o item na lista e o tira dela quando ele fechar (<paramref name="inscreverFechamento"/> liga o aviso de fechamento do item).</summary>
    public static void Registrar<T>(List<T> lista, T item, Action<Action> inscreverFechamento) where T : class
    {
        lista.Add(item);
        inscreverFechamento(() => lista.Remove(item));
    }

    /// <summary>Descarta cada item da lista (um que falhe não impede os outros) e deixa a posição vazia.</summary>
    public static int DescartarTodos<T>(T?[] itens) where T : class, IDisposable
    {
        int n = 0;
        for (int i = 0; i < itens.Length; i++)
        {
            var item = itens[i];
            itens[i] = null;
            if (item is null)
                continue;
            try { item.Dispose(); n++; }
            catch { /* fechando o deck: um que falhe não pode travar o resto */ }
        }
        return n;
    }
}
