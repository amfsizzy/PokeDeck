using System.Text.Json;
using System.Text.Json.Nodes;

namespace PokeIdleMulti;

/// <summary>
/// As respostas da dona às perguntas do simulador ("usa Z-Move?", "usa a forma Mega?"), uma vez por pokémon, num arquivo local
/// (simulador-escolhas.json, na pasta de dados do deck). Só números e sim/não: sem nome de conta, nick nem chat. Nada sai do computador.
/// </summary>
internal sealed class SimuladorEscolhas
{
    private readonly string _path;
    private JsonObject _data = new();

    public SimuladorEscolhas(string? path = null)
    {
        _path = path ?? Path.Combine(AppPaths.DataRoot, "simulador-escolhas.json");
        try
        {
            if (File.Exists(_path) && JsonNode.Parse(File.ReadAllText(_path)) is JsonObject o)
                _data = o;
        }
        catch
        {
            _data = new JsonObject(); // arquivo estragado: recomeça vazio, as perguntas voltam
        }
    }

    /// <summary>Tudo que está guardado, no formato que a página entende: { "idDoPokemon": { "z": bool, "mega": "nao" | idDaEspecie } }.</summary>
    public JsonObject Todas() => (JsonObject)_data.DeepClone();

    /// <summary>Guarda uma resposta. Só aceita tipo "z" (true/false) e "mega" ("nao" ou número); qualquer outra coisa é recusada.</summary>
    public bool Responder(long pokemonId, string tipo, JsonElement valor)
    {
        JsonNode? v;
        if (tipo == "z" && valor.ValueKind is JsonValueKind.True or JsonValueKind.False)
            v = JsonValue.Create(valor.GetBoolean());
        else if (tipo == "mega" && valor.ValueKind == JsonValueKind.String && valor.GetString() == "nao")
            v = JsonValue.Create("nao");
        else if (tipo == "mega" && valor.ValueKind == JsonValueKind.Number && valor.TryGetInt32(out int id) && id > 0)
            v = JsonValue.Create(id);
        else
            return false;
        string chave = pokemonId.ToString();
        if (_data[chave] is not JsonObject por)
            _data[chave] = por = new JsonObject();
        por[tipo] = v;
        Salvar();
        return true;
    }

    /// <summary>Apaga as respostas de um pokémon (o botão "Refazer perguntas"): as perguntas voltam.</summary>
    public void Refazer(long pokemonId)
    {
        if (_data.Remove(pokemonId.ToString()))
            Salvar();
    }

    private void Salvar()
    {
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(_path)!);
            // grava num temporario ao lado e move por cima: uma queda no meio nao deixa o arquivo pela metade
            string temp = _path + ".tmp";
            File.WriteAllText(temp, _data.ToJsonString(), new System.Text.UTF8Encoding(false));
            File.Move(temp, _path, overwrite: true);
        }
        catch (Exception ex)
        {
            Diag.Write("o simulador não conseguiu guardar as respostas: " + ex.Message);
        }
    }
}
