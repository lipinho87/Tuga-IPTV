namespace TugaIPTV;
public sealed class Channel { public string Name { get; set; } = "Sem nome"; public string Url { get; set; } = ""; public string Group { get; set; } = "Outros"; public string? Logo { get; set; } public override string ToString() => Name; }
public sealed class AppState { public string PlaylistUrl { get; set; } = ""; public string XtreamHost { get; set; } = ""; public string XtreamUser { get; set; } = ""; public string XtreamPassword { get; set; } = ""; public List<string> Favorites { get; set; } = []; public List<string> Recent { get; set; } = []; }
