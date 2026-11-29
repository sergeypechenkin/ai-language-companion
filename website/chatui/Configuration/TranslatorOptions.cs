using System.ComponentModel.DataAnnotations;

namespace chatui.Configuration;

public class TranslatorOptions
{
    public const string SectionName = "Translator";

    [Required]
    [Url]
    public string Endpoint { get; init; } = default!;

    /// <summary>
    /// Azure region of the Translator resource. Required by Translator's
    /// global endpoint to route the request to the correct backend.
    /// </summary>
    [Required]
    public string Region { get; init; } = default!;
}
