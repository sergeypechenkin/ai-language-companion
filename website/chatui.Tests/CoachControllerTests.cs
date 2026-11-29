using chatui.Auth;
using chatui.Controllers;
using chatui.Data.Entities;
using chatui.Services;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.AI;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace chatui.Tests;

public sealed class CoachControllerTests
{
    [Theory]
    [InlineData("", "en-US")]
    [InlineData(" ", "en-US")]
    [InlineData("Hello", "invalid")]
    [InlineData("Hello", null)]
    public async Task InvalidInputDoesNotCallFoundry(string text, string? language)
    {
        var client = new FakeClient();
        var controller = Create(client);
        Assert.IsType<BadRequestObjectResult>(await controller.Improve(new(text, language), default));
        Assert.Equal(0, client.Calls);
    }

    [Theory]
    [InlineData(8000, true)]
    [InlineData(8001, false)]
    public async Task EnforcesExactCharacterLimit(int length, bool accepted)
    {
        var client = new FakeClient();
        var result = await Create(client).Improve(new(new string('x', length), "en-US"), default);
        Assert.Equal(accepted, result is OkObjectResult);
        Assert.Equal(accepted ? 1 : 0, client.Calls);
    }

    [Fact]
    public async Task RequiresInvitedUserBeforeCallingFoundry()
    {
        var client = new FakeClient();
        var controller = Create(client, authorized: false);
        await Assert.ThrowsAsync<UnauthorizedAccessException>(() => controller.Improve(new("Hello", "en-US"), default));
        Assert.Equal(0, client.Calls);
    }

    [Fact]
    public async Task PreservesUserTextAndSelectsRequestedLanguage()
    {
        var client = new FakeClient();
        var controller = Create(client);
        var result = Assert.IsType<OkObjectResult>(await controller.Improve(new("  original text  ", "fr-FR"), default));
        Assert.Equal("no-store", controller.Response.Headers.CacheControl);
        Assert.Contains("French", client.Messages[0].Text);
        Assert.Equal("  original text  ", client.Messages[1].Text);
        Assert.Equal(ReasoningEffort.Low, client.Options?.Reasoning?.Effort);
        Assert.Contains("model;dur=", controller.Response.Headers["Server-Timing"].ToString());
        Assert.Contains("\"data\":\"Improved\"", System.Text.Json.JsonSerializer.Serialize(result.Value));
    }

    [Fact]
    public async Task EmptyResponseIsAnExplicitFailure()
    {
        var result = Assert.IsType<ObjectResult>(await Create(new FakeClient { Output = "" }).Improve(new("Hello", "en-US"), default));
        Assert.Equal(502, result.StatusCode);
    }

    [Fact]
    public async Task ConnectionFailureReturnsBadGateway()
    {
        var result = Assert.IsType<ObjectResult>(await Create(new FakeClient { Failure = new HttpRequestException() }).Improve(new("Hello", "en-US"), default));
        Assert.Equal(502, result.StatusCode);
    }

    [Fact]
    public async Task RequestCancellationIsNotConvertedToSuccess()
    {
        using var cancellation = new CancellationTokenSource();
        cancellation.Cancel();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() =>
            Create(new FakeClient()).Improve(new("Hello", "en-US"), cancellation.Token));
    }

    private static CoachController Create(FakeClient client, bool authorized = true) =>
        new(new FakeUserContext(authorized), client, new TranslatorTelemetry(), NullLogger<CoachController>.Instance)
        {
            ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext() },
        };

    private sealed class FakeUserContext(bool authorized) : IUserContext
    {
        public Task<User> GetCurrentAsync(CancellationToken cancellationToken = default) =>
            authorized ? Task.FromResult(new User()) : throw new UnauthorizedAccessException();
    }

    private sealed class FakeClient : IChatClient
    {
        public int Calls { get; private set; }
        public List<ChatMessage> Messages { get; private set; } = [];
        public ChatOptions? Options { get; private set; }
        public string Output { get; init; } = "Improved";
        public Exception? Failure { get; init; }
        public Task<ChatResponse> GetResponseAsync(IEnumerable<ChatMessage> messages, ChatOptions? options = null, CancellationToken cancellationToken = default)
        {
            cancellationToken.ThrowIfCancellationRequested();
            Calls++;
            Messages = messages.ToList();
            Options = options;
            if (Failure is not null) throw Failure;
            return Task.FromResult(new ChatResponse(new ChatMessage(ChatRole.Assistant, Output)));
        }
        public IAsyncEnumerable<ChatResponseUpdate> GetStreamingResponseAsync(IEnumerable<ChatMessage> messages, ChatOptions? options = null, CancellationToken cancellationToken = default) =>
            throw new NotSupportedException();
        public object? GetService(Type serviceType, object? serviceKey = null) => null;
        public void Dispose() { }
    }
}
