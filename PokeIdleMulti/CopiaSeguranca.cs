namespace PokeIdleMulti;

/// <summary>A cópia do deck.json antes de uma migração.</summary>
internal static class CopiaSeguranca
{
    /// <summary>
    /// Copia o deck.json antes de uma migração. Se a cópia já existe, não faz nada; se falhar, o deck segue e uma linha mascarada
    /// (só o tipo do erro, sem caminho nem nome de usuário) vai para o deck.log da mesma pasta.
    /// </summary>
    public static bool Fazer(string origem, string destino)
    {
        try
        {
            if (File.Exists(destino))
                return true;
            File.Copy(origem, destino, false);
            return true;
        }
        catch (Exception e)
        {
            try
            {
                string pasta = Path.GetDirectoryName(Path.GetFullPath(origem)) ?? ".";
                LogDeck.Anexar(pasta, LogDeck.Formatar(DateTime.Now, $"aviso: a cópia de segurança do deck.json não foi gravada ({e.GetType().Name})"));
            }
            catch { /* sem log também: o deck segue */ }
            return false;
        }
    }
}
