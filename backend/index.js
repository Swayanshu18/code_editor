import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import Docker from 'dockerode';
import fs from 'fs/promises';
import path from 'path';
import os from 'os';
import { GoogleGenerativeAI } from '@google/generative-ai';
import { performance } from 'perf_hooks'; // To measure time

// --- INITIAL SETUP ---
dotenv.config();
const app = express();
app.use(cors());
app.use(express.json());

// Initialize Docker and Google AI clients
const docker = new Docker();
const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
const aiModel = genAI.getGenerativeModel({ model: "gemini-1.5-flash" });


// --- DOCKER SANDBOX ROUTE ---
app.post('/run', async (req, res) => {
  const { language, code } = req.body;
  if (!code) {
    return res.status(400).json({ error: "No code provided." });
  }

  const languageConfigs = {
    cpp: { image: 'gcc:latest', fileName: 'main.cpp', command: ['bash', '-c', 'g++ main.cpp -o main.out && ./main.out'] },
    python: { image: 'python:latest', fileName: 'main.py', command: ['python', 'main.py'] },
    csharp: { image: 'mcr.microsoft.com/dotnet/sdk:latest', fileName: 'Main.cs', command: ['bash', '-c', 'dotnet script Main.cs'] },
  };

  const config = languageConfigs[language];
  if (!config) return res.status(400).json({ error: "Unsupported language." });

  let tempDir, container;
  const executionTimeout = 10000;

  try {
    const startTime = performance.now(); // Start timer

    const tempPrefix = path.join(os.tmpdir(), 'code-runner-');
    tempDir = await fs.mkdtemp(tempPrefix);
    await fs.writeFile(path.join(tempDir, config.fileName), code);

    const stream = await docker.run(config.image, config.command, null, {
      HostConfig: {
        Binds: [`${tempDir}:/app`],
        Memory: 256 * 1024 * 1024, // 256 MB
        CpuShares: 512,
        NetworkMode: 'none',
      },
      WorkingDir: '/app',
      Tty: false,
    });
    
    const [result, createdContainer] = stream;
    container = createdContainer;
    
    const endTime = performance.now(); // Stop timer
    const executionTime = (endTime - startTime).toFixed(2);

    const logs = await container.logs({ stdout: true, stderr: true });
    const stats = await container.stats({ stream: false });
    const memoryUsage = (stats.memory_stats.usage / 1024 / 1024).toFixed(2); // In MB

    res.json({
        success: result.StatusCode === 0,
        output: logs.toString('utf8'),
        statusCode: result.StatusCode,
        executionTime: `${executionTime} ms`,
        memoryUsage: `${memoryUsage} MB`,
    });

  } catch (error) {
    res.status(500).json({ error: "An error occurred during execution.", details: error.message });
  } finally {
    if (container) await container.remove({ force: true });
    if (tempDir) await fs.rm(tempDir, { recursive: true, force: true });
  }
});


// --- NEW AI ANALYSIS ROUTE ---
app.post('/api/analyze', async (req, res) => {
    try {
        const { code, language } = req.body;
        const prompt = `
            As an expert code analyst, analyze the following ${language} code.
            Provide a brief, one-sentence summary of its purpose.
            Then, provide the estimated Time Complexity and Space Complexity.
            
            Code:
            \`\`\`${language}
            ${code}
            \`\`\`

            Format your response exactly like this, with no extra text or explanations:
            Purpose: [Your one-sentence summary here]
            Time Complexity: O(...)
            Space Complexity: O(...)
        `;

        const result = await aiModel.generateContent(prompt);
        const analysis = await result.response.text();
        res.json({ analysis });

    } catch (error) {
        console.error("Error in AI analysis:", error);
        res.status(500).json({ error: "Failed to get AI analysis." });
    }
});


// --- AI STREAMING ROUTE (for code generation) ---
app.post('/api/ai-stream', async (req, res) => {
    // This route remains the same as before
    try {
        const { code, language, task } = req.body;
        res.setHeader('Content-Type', 'text/event-stream');
        res.setHeader('Cache-Control', 'no-cache');
        res.setHeader('Connection', 'keep-alive');
        res.flushHeaders();

        const prompt = `
          You are an expert AI programming assistant.
          A user has provided the following code written in ${language}.
          --- CODE START ---
          ${code}
          --- CODE END ---
          The user wants you to perform this task: "${task}".
          Your mission is to provide ONLY the complete, corrected, or optimized code.
          Do NOT include any explanations, comments, or introductory sentences.
          Just return the raw, modified code block.
        `;
        
        const result = await aiModel.generateContentStream(prompt);

        for await (const chunk of result.stream) {
          const chunkText = chunk.text();
          res.write(`data: ${JSON.stringify({ token: chunkText })}\n\n`);
        }
        
        res.write(`data: ${JSON.stringify({ event: 'end' })}\n\n`);
        res.end();

    } catch (error) {
        console.error("Error in AI stream:", error);
        res.write(`data: ${JSON.stringify({ error: "Failed to get AI response" })}\n\n`);
        res.end();
    }
});


// --- START THE SERVER ---
const PORT = 5000;
app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});
