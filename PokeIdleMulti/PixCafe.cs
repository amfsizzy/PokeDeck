using System.Text;

namespace PokeIdleMulti;

/// <summary>
/// O Pix do botão "Quer me pagar um cafézinho?": chave aleatória (nenhum nome, e-mail, CPF ou telefone) e o "copia e cola" no
/// padrão BR Code do Banco Central (Pix estático, sem valor: a pessoa escolhe). O QR que a tela mostra é desenhado desse mesmo
/// texto por scripts/gerar-pix-qr.py, que decodifica a imagem e confere que é igual a <see cref="Payload"/>.
/// </summary>
internal static class PixCafe
{
    public const string Key = "cf22bb60-6f2d-406f-b136-7418a74c4c54";

    /// <summary>O "Pix copia e cola" completo, com o CRC16 no fim.</summary>
    public static string Payload { get; } = Build(Key);

    internal static string Build(string key)
    {
        string account = Tlv("00", "br.gov.bcb.pix") + Tlv("01", key);
        string body = Tlv("00", "01") + Tlv("01", "11") + Tlv("26", account) + Tlv("52", "0000") + Tlv("53", "986")
            + Tlv("58", "BR") + Tlv("59", "PokeDeck") + Tlv("60", "BRASIL") + Tlv("62", Tlv("05", "***")) + "6304";
        return body + Crc16(body);
    }

    private static string Tlv(string id, string value) => id + value.Length.ToString("00") + value;

    /// <summary>CRC16-CCITT (polinômio 0x1021, início 0xFFFF), 4 dígitos hexadecimais maiúsculos.</summary>
    internal static string Crc16(string text)
    {
        ushort crc = 0xFFFF;
        foreach (byte b in Encoding.ASCII.GetBytes(text))
        {
            crc ^= (ushort)(b << 8);
            for (int i = 0; i < 8; i++)
                crc = (crc & 0x8000) != 0 ? (ushort)((crc << 1) ^ 0x1021) : (ushort)(crc << 1);
        }
        return crc.ToString("X4");
    }
}
