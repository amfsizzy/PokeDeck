using System.Text.Json;
using System.Text.Json.Nodes;

namespace PokeIdleMulti;

/// <summary>
/// Medição por caçada guardada no disco (só números e o slug da caçada, nunca nick), um arquivo por conta: <c>medicao-conta-N.json</c> na pasta do assistente
/// (dentro dos dados do usuário, fora do repositório). Passa pela mesma lista de permitidos da janela do simulador (SimuladorFiltro.CopiarTrecho).
/// O arquivo guarda o trecho atual e um histórico dos trechos já fechados (no máximo 100, sem duplicar).
/// </summary>
internal static class MedicaoDisco
{
    private const int MaxHistorico = 100;
    private static readonly object _trava = new();

    /// <summary>Grava a medição da conta; devolve false se não havia medição ou se não deu para gravar (nunca derruba o deck).</summary>
    public static bool Gravar(string pasta, int conta, JsonNode? medicao)
    {
        if (medicao is not JsonObject med || conta < 1 || conta > 99)
            return false;
        try
        {
            lock (_trava)
            {
                Directory.CreateDirectory(pasta);
                string arq = Path.Combine(pasta, $"medicao-conta-{conta}.json");
                var historico = new JsonArray();
                var vistos = new HashSet<string>();
                // arquivo antigo grande demais (mexido a mao ou corrompido) e ignorado, nao lido
                if (File.Exists(arq) && new FileInfo(arq).Length <= 2_000_000 && JsonNode.Parse(File.ReadAllText(arq)) is JsonObject antigo && antigo["historico"] is JsonArray ha)
                    foreach (var t in ha)
                        if (SimuladorFiltro.CopiarTrecho(t as JsonObject) is JsonObject c && vistos.Add(Chave(c)))
                            historico.Add(c);
                if (med["anteriores"] is JsonArray novos)
                    foreach (var t in novos.Take(30))
                        if (SimuladorFiltro.CopiarTrecho(t as JsonObject) is JsonObject c && vistos.Add(Chave(c)))
                            historico.Add(c);
                while (historico.Count > MaxHistorico)
                    historico.RemoveAt(0);
                var saida = new JsonObject
                {
                    ["gravadoEm"] = DateTime.Now.ToString("o"),
                    ["atual"] = SimuladorFiltro.CopiarTrecho(med["atual"] as JsonObject),
                    ["historico"] = historico,
                };
                string tmp = arq + ".tmp";
                File.WriteAllText(tmp, saida.ToJsonString(new JsonSerializerOptions { WriteIndented = true }));
                File.Move(tmp, arq, true);
                return true;
            }
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException)
        {
            try { File.Delete(Path.Combine(pasta, $"medicao-conta-{conta}.json.tmp")); } catch { } // nao deixa o .tmp para tras
            return false;
        }
    }

    private static string Chave(JsonObject t) =>
        string.Join("|", new[] { "slug", "ativoId", "tempoAtivoSeg", "abates" }.Select(k => t[k]?.ToJsonString() ?? ""));
}
