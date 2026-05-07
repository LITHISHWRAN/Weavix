use js_sys::JsString;
use petgraph::algo::{astar, page_rank};
use petgraph::graph::{DiGraph, NodeIndex};
use petgraph::visit::Bfs;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use wasm_bindgen::prelude::*;

// ---------------------------------------------------------------------------
// Serialization types
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
struct EdgeInput {
    source: String,
    target: String,
    weight: Option<f32>,
}

#[derive(Serialize)]
struct BfsResult {
    path: String,
    distance: u32,
}

#[derive(Serialize)]
struct ShortestPathResult {
    path: Vec<String>,
    cost: f32,
}

// ---------------------------------------------------------------------------
// DependencyGraph
// ---------------------------------------------------------------------------

#[wasm_bindgen]
pub struct DependencyGraph {
    graph: DiGraph<String, f32>,
    node_index: HashMap<String, NodeIndex>,
}

#[wasm_bindgen]
impl DependencyGraph {
    #[wasm_bindgen(constructor)]
    pub fn new() -> DependencyGraph {
        DependencyGraph {
            graph: DiGraph::new(),
            node_index: HashMap::new(),
        }
    }

    fn get_or_insert(&mut self, path: &str) -> NodeIndex {
        if let Some(&idx) = self.node_index.get(path) {
            return idx;
        }
        let idx = self.graph.add_node(path.to_string());
        self.node_index.insert(path.to_string(), idx);
        idx
    }

    /// Load edges from a JSON array of `{source, target, weight?}` objects.
    pub fn load_edges(&mut self, edges_json: &str) -> Result<(), JsValue> {
        let edges: Vec<EdgeInput> = serde_json::from_str(edges_json)
            .map_err(|e| JsValue::from_str(&e.to_string()))?;

        for edge in edges {
            let src = self.get_or_insert(&edge.source);
            let tgt = self.get_or_insert(&edge.target);
            self.graph.add_edge(src, tgt, edge.weight.unwrap_or(1.0));
        }

        Ok(())
    }

    /// BFS from `seed`, up to `max_depth` hops.
    /// Returns JSON array of `{path, distance}`.
    pub fn bfs_neighbors(&self, seed: &str, max_depth: u32) -> Result<String, JsValue> {
        let start = match self.node_index.get(seed) {
            Some(&idx) => idx,
            None => return Ok("[]".to_string()),
        };

        let mut results: Vec<BfsResult> = Vec::new();
        let mut visited: HashMap<NodeIndex, u32> = HashMap::new();
        visited.insert(start, 0);

        let mut frontier = vec![start];

        for depth in 1..=max_depth {
            let mut next_frontier: Vec<NodeIndex> = Vec::new();

            for node in &frontier {
                // Outgoing edges
                for neighbor in self.graph.neighbors(*node) {
                    if !visited.contains_key(&neighbor) {
                        visited.insert(neighbor, depth);
                        next_frontier.push(neighbor);
                        results.push(BfsResult {
                            path: self.graph[neighbor].clone(),
                            distance: depth,
                        });
                    }
                }
                // Incoming edges (bidirectional BFS like TypeScript version)
                for neighbor in self
                    .graph
                    .neighbors_directed(*node, petgraph::Direction::Incoming)
                {
                    if !visited.contains_key(&neighbor) {
                        visited.insert(neighbor, depth);
                        next_frontier.push(neighbor);
                        results.push(BfsResult {
                            path: self.graph[neighbor].clone(),
                            distance: depth,
                        });
                    }
                }
            }

            if next_frontier.is_empty() {
                break;
            }
            frontier = next_frontier;
        }

        serde_json::to_string(&results).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    /// Compute PageRank scores.
    /// Returns JSON object `{path -> score}`.
    pub fn pagerank(&self, damping: f64, iterations: u32) -> Result<String, JsValue> {
        let scores = page_rank(&self.graph, damping as f32, iterations as usize);

        let mut map: HashMap<&str, f32> = HashMap::new();
        for (idx, score) in scores.iter().enumerate() {
            let node_idx = NodeIndex::new(idx);
            if let Some(label) = self.graph.node_weight(node_idx) {
                map.insert(label.as_str(), *score);
            }
        }

        serde_json::to_string(&map).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    /// Find the shortest (lowest-cost) path between two files.
    /// Returns JSON `{path: string[], cost: number}`, or an error if unreachable.
    pub fn shortest_path(&self, from: &str, to: &str) -> Result<String, JsValue> {
        let start = self
            .node_index
            .get(from)
            .copied()
            .ok_or_else(|| JsValue::from_str(&format!("node not found: {from}")))?;
        let goal = self
            .node_index
            .get(to)
            .copied()
            .ok_or_else(|| JsValue::from_str(&format!("node not found: {to}")))?;

        match astar(
            &self.graph,
            start,
            |n| n == goal,
            |e| *e.weight(),
            |_| 0.0,
        ) {
            Some((cost, node_path)) => {
                let path: Vec<String> = node_path
                    .iter()
                    .map(|&n| self.graph[n].clone())
                    .collect();
                let result = ShortestPathResult { path, cost };
                serde_json::to_string(&result).map_err(|e| JsValue::from_str(&e.to_string()))
            }
            None => Err(JsValue::from_str(&format!(
                "no path from {from} to {to}"
            ))),
        }
    }

    /// Return node count (for diagnostics).
    pub fn node_count(&self) -> u32 {
        self.graph.node_count() as u32
    }

    /// Return edge count (for diagnostics).
    pub fn edge_count(&self) -> u32 {
        self.graph.edge_count() as u32
    }
}
