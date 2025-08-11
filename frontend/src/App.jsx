import { useState, useEffect, useRef } from "react";
import Editor from "@monaco-editor/react";
import axios from "axios";
import Split from 'react-split';
import './App.css';

// Using simple language keys ('cpp', 'python') for our Docker backend
const languages = [
  { name: 'C++', key: 'cpp', monaco: 'cpp', defaultCode: `#include <iostream>\n\nint main() {\n    std::cout << "Hello from Docker!";\n    return 0;\n}`},
  { name: 'Python', key: 'python', monaco: 'python', defaultCode: `print("Hello from Docker!")`},
  { name: 'C#', key: 'csharp', monaco: 'csharp', defaultCode: `Console.WriteLine("Hello from Docker!");`},
];

function App() {
  const [selectedLanguage, setSelectedLanguage] = useState(languages[0]);
  const [code, setCode] = useState(selectedLanguage.defaultCode);
  const [output, setOutput] = useState(null); // Will hold the main output text
  const [runStats, setRunStats] = useState(null); // Will hold { time, memory }
  const [analysis, setAnalysis] = useState(null); // Will hold AI analysis
  const [isRunning, setIsRunning] = useState(false);
  const [isAiRunning, setIsAiRunning] = useState(false);
  const [theme, setTheme] = useState(() => localStorage.getItem('theme') || 'dark');
  const eventSourceRef = useRef(null);

  // Clear outputs when language changes
  const handleLanguageChange = (e) => {
    const langKey = e.target.value;
    const newLang = languages.find(lang => lang.key === langKey);
    setSelectedLanguage(newLang);
    setCode(newLang.defaultCode);
    setOutput(null);
    setRunStats(null);
    setAnalysis(null);
  };
  
  const toggleTheme = () => setTheme(prevTheme => (prevTheme === 'dark' ? 'light' : 'dark'));
  useEffect(() => { document.body.setAttribute('data-theme', theme); localStorage.setItem('theme', theme); }, [theme]);
  useEffect(() => { return () => { if (eventSourceRef.current) eventSourceRef.current.close(); }; }, []);

  const callAiAgent = async (task) => {
    if (eventSourceRef.current) {
      eventSourceRef.current.close();
    }
    
    setIsAiRunning(true);
    // Clear all previous outputs
    setOutput(`AI is thinking about how to "${task}"...`);
    setRunStats(null);
    setAnalysis(null);
    setCode(''); // Clear the editor to show the new code typing out

    try {
      const response = await fetch("http://localhost:5000/api/ai-stream", {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
              code,
              language: selectedLanguage.name,
              task
          })
      });

      const reader = response.body.getReader();
      const decoder = new TextDecoder();

      const readStream = async () => {
        const { done, value } = await reader.read();
        if (done) {
          setIsAiRunning(false);
          setOutput("AI has finished generating.");
          return;
        }

        const chunk = decoder.decode(value);
        const lines = chunk.split('\n\n').filter(line => line.startsWith('data: '));

        for (const line of lines) {
          const jsonStr = line.replace('data: ', '');
          try {
            const data = JSON.parse(jsonStr);
            if (data.token) {
              setCode(prev => prev + data.token);
            } else if (data.event === 'end') {
              setIsAiRunning(false);
              setOutput("AI has finished generating.");
              reader.cancel();
              return;
            }
          } catch (e) {
            console.error('Failed to parse SSE message:', jsonStr);
          }
        }
        readStream(); // Continue reading the stream
      };
      readStream();

    } catch (err) {
      console.error("Connection to AI agent failed:", err);
      setOutput("Could not connect to the AI agent.");
      setIsAiRunning(false);
    }
  };

  const runCode = async () => {
    if (!code.trim()) return;
    setIsRunning(true);
    // Clear all previous results
    setAnalysis(null);
    setOutput("Running code and getting AI analysis...");
    setRunStats(null);
    try {
      // Step 1: Run the code in Docker
      const runResult = await axios.post("http://localhost:5000/run", {
        language: selectedLanguage.key,
        code: code,
      });
      
      // Set run results first
      setOutput(runResult.data.output || "Execution finished with no output.");
      setRunStats({
        time: runResult.data.executionTime,
        memory: runResult.data.memoryUsage
      });

      // Step 2: Analyze the code for complexity
      const analysisResult = await axios.post("http://localhost:5000/api/analyze", {
        language: selectedLanguage.name,
        code: code
      });
      setAnalysis(analysisResult.data.analysis);

    } catch (err) {
      console.error(err);
      const errorMsg = err.response ? err.response.data.details || JSON.stringify(err.response.data) : err.message;
      setOutput(`An error occurred: ${errorMsg}`);
      setRunStats(null);
      setAnalysis(null);
    } finally {
      setIsRunning(false);
    }
  };

  const isLoading = isRunning || isAiRunning;

  return (
    <div className="app-container">
      <header className="header">
        <h1>Online Compiler</h1>
        <div className="controls">
            <select className="language-select" value={selectedLanguage.key} onChange={handleLanguageChange} disabled={isLoading}>
              {languages.map(lang => ( <option key={lang.key} value={lang.key}>{lang.name}</option> ))}
            </select>
            <button className="theme-toggle-btn" onClick={toggleTheme}>
              {theme === 'dark' ? 'Light Mode' : 'Dark Mode'}
            </button>
        </div>
      </header>

      <Split className="panels-container" sizes={[60, 40]} minSize={200} gutterSize={10} cursor="col-resize">
        <div className="panel editor">
          <div className="editor-wrapper">
            <Editor
              height="100%"
              language={selectedLanguage.monaco}
              value={code}
              theme={theme === 'dark' ? 'vs-dark' : 'light'}
              onChange={(value) => setCode(value || "")}
              options={{ fontSize: 14, minimap: { enabled: false }, readOnly: isLoading }}
            />
          </div>
          <div className="action-buttons">
            <button className="run-btn" onClick={runCode} disabled={isLoading}>
              {isRunning ? "Running & Analyzing..." : "Run Code"}
            </button>
            <button className="ai-btn optimize" onClick={() => callAiAgent("Optimize this code for performance and readability")} disabled={isLoading}>
              {isAiRunning ? "Optimizing..." : "✨ Optimize Code"}
            </button>
            <button className="ai-btn fix" onClick={() => callAiAgent("Find and fix any errors in this code")} disabled={isLoading}>
              {isAiRunning ? "🛠️ Thinking..." : "🛠️ Fix Errors"}
            </button>
          </div>
        </div>
        <div className="panel output">
          <div className="output-wrapper">
            <div className="output-box">
              {runStats && (
                <div className="stats-container">
                  <div className="stat-item"><strong>Time:</strong> {runStats.time}</div>
                  <div className="stat-item"><strong>Memory:</strong> {runStats.memory}</div>
                </div>
              )}
              {analysis && (
                <>
                    <h3>AI Analysis:</h3>
                    <pre>{analysis}</pre>
                </>
              )}
              {output && (
                <>
                  <h3>Output:</h3>
                  <pre>{output}</pre>
                </>
              )}
              {!output && !analysis && !runStats && !isLoading && (
                <div className="placeholder-text">Run code or use AI features to see results here.</div>
              )}
            </div>
          </div>
        </div>
      </Split>
    </div>
  );
}

export default App;